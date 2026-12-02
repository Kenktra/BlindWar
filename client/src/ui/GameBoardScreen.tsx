import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AI_DIFFICULTY_CATALOG,
  ARMY_COMPOSITION,
  CARD_CATALOG,
  CARD_DOSSIERS,
  CHARACTER_CATALOG,
  CHARACTER_DOSSIERS,
  CHARACTER_TYPES,
  PIECE_TUTORIALS,
  SPECIAL_RULE_TUTORIALS,
  THEME_LIST,
  TOTAL_PIECES_PER_PLAYER,
  autoCompletePlacement,
  canPlayerPlayCard,
  chooseAiPlacement,
  computeGuetteurReconZoneKeys,
  coordKey,
  coordToNotation,
  countCharacters,
  createAiTrainingMatch,
  createMatchState,
  executeAiTurnStep,
  executePieceMove,
  filterTutorialsByQuery,
  finalizePlacementOnTimerExpired,
  generateCavalierJumpCandidates,
  generateMoveCandidatesForPiece,
  generateRetreatCandidatesForPiece,
  generateTeleportCandidatesForPiece,
  generateTraqueurMarkCandidates,
  getOwnEdgeRow,
  getThemesForVisualStyle,
  isCardAllowedOnCharacter,
  isInPlacementZone,
  markTraqueurTarget,
  playCard,
  projectMatchStateForSpectator,
  projectMatchStateForViewer,
  proposeOrAcceptMutualDraw,
  resignMatch,
  runDefaultTutorialOpponentStep,
  selectSoldierPromotion,
  skipBerserkerRageMove,
  stopCavalierJumpChain,
  submitPlayerPlacement,
  tickMatchClock,
  type AiDifficulty,
  type AnnotationColor,
  type AnnotationTool,
  type CardDrawNotificationView,
  type CardNotificationCategory,
  type CardNotificationView,
  type CardPlayPayload,
  type CardType,
  type CharacterType,
  type ClientActionLogEntryView,
  type ClientMatchView,
  type Coord,
  type GameEventType,
  type LastMoveInfo,
  type MoveCandidate,
  type MoveCandidateKind,
  type PersonalBoardAnnotations,
  type PlacementEntry,
  type PlayerColor,
  type ServerMatchState,
  type ServerPieceRecord,
  type ThemeId,
  type TutorialScenarioSpec,
  type VisibilityContext,
  type VisualStyleMode,
} from '../../../shared/src/index.js';
import {
  clearAllPersonalAnnotations,
  countPersonalAnnotations,
  createInitialAnnotationsByPlayer,
  eraseAnnotationsAtSquare,
  removeArrowById,
  toggleOrReplaceSquareMark,
  toggleOrUpsertArrow,
} from '../board/annotations.js';
import { PhaserBoardCanvas } from '../board/PhaserBoardCanvas.js';
import { selectContextualTip } from '../board/contextualTutorials.js';
import { CardArtwork } from '../components/CardArtwork.js';
import { CardDescriptionPanel } from '../components/CardDescriptionPanel.js';
import { InGameHelpModal } from '../components/InGameHelpModal.js';
import { PieceArtwork, PieceAvatar } from '../components/PieceArtwork.js';
import { PieceDescriptionPanel } from '../components/PieceDescriptionPanel.js';
import {
  type UserSettings,
  dismissContextualTip,
  loadDismissedContextualTips,
  markTutorialScenarioCompleted,
  playTacticalSfx,
  resetContextualTips,
} from '../services/apiClient.js';

type MobileDrawerTab = 'none' | 'cards' | 'log' | 'graveyard' | 'effects' | 'menu';

const EVENT_TYPE_META: Readonly<
  Record<GameEventType, { readonly icon: string; readonly label: string; readonly colorClass: string }>
> = {
  PIECE_MOVED: { icon: 'DEPL', label: 'Déplacement', colorClass: 'bw-ev-move' },
  PIECE_CAPTURED: { icon: 'ELIM', label: 'Élimination', colorClass: 'bw-ev-capture' },
  CARD_PLAYED: { icon: '🃏', label: 'Carte jouée', colorClass: 'bw-ev-card' },
  EFFECT_ACTIVATED: { icon: '⚡', label: 'Effet déclenché', colorClass: 'bw-ev-effect' },
  PIECE_REVEALED: { icon: '👁️', label: 'Révélation', colorClass: 'bw-ev-reveal' },
  TURN_CHANGED: { icon: '🔄', label: 'Changement de tour', colorClass: 'bw-ev-turn' },
  GAME_ENDED: { icon: '🏁', label: 'Fin de partie', colorClass: 'bw-ev-end' },
};

const CARD_CATEGORY_META: Readonly<
  Record<CardNotificationCategory, { readonly label: string; readonly className: string }>
> = {
  offensive: { label: 'CARTE OFFENSIVE', className: 'bw-card-cat-offensive' },
  defensive: { label: 'CARTE DÉFENSIVE', className: 'bw-card-cat-defensive' },
  recon: { label: 'RECONNAISSANCE', className: 'bw-card-cat-recon' },
  tactical: { label: 'MANŒUVRE TACTIQUE', className: 'bw-card-cat-control' },
};

function formatLastMoveSummary(lastMove: LastMoveInfo): {
  readonly badge: string;
  readonly mainText: string;
  readonly detailText: string | null;
} {
  const actorLabel = lastMove.actor === 'red' ? '🔴 Rouge' : '⚫ Noir';
  const fromNot = lastMove.from ? coordToNotation(lastMove.from) : null;
  const toNot = coordToNotation(lastMove.to);
  const elimNots = lastMove.eliminatedCoords.map(coordToNotation);

  switch (lastMove.kind) {
    case 'cavalier_leap':
      return {
        badge: 'Bond Équestre (L)',
        mainText: `${actorLabel} : Cavalier ${fromNot ?? '?'} ↷ ${toNot}`,
        detailText:
          elimNots.length > 0
            ? `Élimination après bond en ${elimNots.join(', ')}`
            : 'Bond en « L » par-dessus les obstacles intermédiaires',
      };
    case 'cavalier_jump': {
      const chainPath =
        lastMove.steps.length > 1
          ? [
              coordToNotation(lastMove.steps[0]!.from),
              ...lastMove.steps.map((s) => coordToNotation(s.to)),
            ].join(' → ')
          : `${fromNot ?? '?'} → ${toNot}`;
      return {
        badge: 'Saut Percée (Cavalier)',
        mainText: `${actorLabel} : ${chainPath}`,
        detailText:
          elimNots.length > 0
            ? `Pièce(s) éliminée(s) en ${elimNots.join(', ')}`
            : null,
      };
    }
    case 'berserker_rage': {
      const chainPath =
        lastMove.steps.length > 1
          ? [
              coordToNotation(lastMove.steps[0]!.from),
              ...lastMove.steps.map((s) => coordToNotation(s.to)),
            ].join(' → ')
          : `${fromNot ?? '?'} → ${toNot}`;
      return {
        badge: '⚔ Rage Berserker',
        mainText: `${actorLabel} : ${chainPath}`,
        detailText:
          elimNots.length > 0
            ? `Élimination en ${elimNots.join(', ')} + 2e déplacement`
            : '2e déplacement de Rage',
      };
    }
    case 'teleportation':
      return {
        badge: '🌀 Téléportation',
        mainText: `${actorLabel} : ${fromNot ?? '?'} ⇢ ${toNot}`,
        detailText: 'Déplacement par carte Téléportation',
      };
    case 'retreat_move':
      return {
        badge: '↩️ Retreat',
        mainText: `${actorLabel} : ${fromNot ?? '?'} → ${toNot}`,
        detailText: 'Repli tactique d’1 case en arrière',
      };
    case 'retreat_capture':
      return {
        badge: 'Retreat Offensif',
        mainText: `${actorLabel} : ${fromNot ?? '?'} → ${toNot}`,
        detailText:
          elimNots.length > 0
            ? `Élimination arrière en ${elimNots.join(', ')}`
            : 'Attaque arrière',
      };
    case 'resurrection':
      return {
        badge: '✨ Résurrection',
        mainText: `${actorLabel} : Déploiement en ${toNot}`,
        detailText: 'Retour d’une pièce alliée sur sa ligne de départ',
      };
    case 'recrutement':
      return {
        badge: '🎺 Recrutement',
        mainText: `${actorLabel} : Soldat déployé en ${toNot}`,
        detailText: 'Renfort Soldat sur la ligne de départ',
      };
    case 'piercing_strike':
      return {
        badge: 'Frappe Traversante',
        mainText: `${actorLabel} : Exécuteur ${fromNot ?? '?'} → ${toNot}`,
        detailText:
          elimNots.length > 0
            ? `Cible arrière abattue en ${elimNots.join(', ')}${lastMove.passedThroughCoord ? ` (à travers ${coordToNotation(lastMove.passedThroughCoord)})` : ''}`
            : lastMove.blockedAtCoord
              ? `Frappe bloquée en ${coordToNotation(lastMove.blockedAtCoord)}`
              : 'Frappe traversante sans mouvement',
      };
    case 'crossbow_shot':
      return {
        badge: 'Tir d’Arbalète',
        mainText: `${actorLabel} : Arbalétrier ${fromNot ?? '?'} → ${toNot}`,
        detailText:
          elimNots.length > 0
            ? `Cible éliminée à distance en ${elimNots.join(', ')}`
            : lastMove.blockedAtCoord
              ? `Tir bloqué en ${coordToNotation(lastMove.blockedAtCoord)}`
              : 'Tir à distance sans déplacement',
      };
    case 'capture_move':
      return {
        badge: 'Élimination',
        mainText: `${actorLabel} : ${fromNot ?? '?'} → ${toNot}`,
        detailText:
          elimNots.length > 0
            ? `Pièce éliminée en ${elimNots.join(', ')}${lastMove.promotedAtCoord ? ' • Soldat promu !' : ''}`
            : lastMove.blockedAtCoord
              ? `Attaque bloquée en ${coordToNotation(lastMove.blockedAtCoord)}`
              : null,
      };
    case 'promotion':
      return {
        badge: 'Promotion',
        mainText: `${actorLabel} : ${fromNot ?? '?'} → ${toNot}`,
        detailText: 'Soldat promu au bord adverse !',
      };
    case 'normal_move':
    default:
      return {
        badge: lastMove.promotedAtCoord ? 'Promotion' : 'Dernier coup',
        mainText: `${actorLabel} : ${fromNot ?? '?'} → ${toNot}`,
        detailText: lastMove.promotedAtCoord
          ? 'Soldat promu au bord adverse !'
          : lastMove.blockedAtCoord
            ? `🛡️ Attaque bloquée en ${coordToNotation(lastMove.blockedAtCoord)}`
            : null,
      };
  }
}

/**
 * Reconstructs a client-safe ServerPieceRecord array & VisibilityContext from the
 * viewer's projected view for move, Traqueur-mark, and card target highlighting.
 */
function buildPseudoServerPiecesAndContext(
  view: ClientMatchView,
  viewerColor: PlayerColor,
): { readonly pieces: ServerPieceRecord[]; readonly visContext: VisibilityContext } {
  const viewerMarkedTargetId =
    view.pieces.find((ep) => ep.owner !== viewerColor && ep.traqueurMarkedByViewer)?.id ?? null;

  const pieces: ServerPieceRecord[] = view.pieces.map((pv) => ({
    id: pv.id,
    owner: pv.owner,
    character: pv.character ?? 'soldat',
    promotedFrom: null,
    position: pv.position,
    alive: true,
    progressionDirection:
      pv.progressionDirectionVisible ?? (pv.owner === 'red' ? -1 : 1),
    reversalCount: 0,
    kamikazeHitsTaken: pv.kamikazeHitsTakenVisible ?? 0,
    hasKamikaze: pv.hasKamikazeVisible,
    invincibleTicksRemaining: pv.isInvincible ? 2 : 0,
    hasProtection: pv.isProtectedVisible,
    counterEspionageTicksRemaining: pv.hasCounterEspionageVisible ? 2 : 0,
    espionageRevealedTicksTo: { red: 0, black: 0 },
    tempRevealedTicksTo: {
      red:
        (pv.revealKind === 'temporary' || pv.revealKind === 'proximity') &&
        viewerColor === 'red'
          ? 2
          : 0,
      black:
        (pv.revealKind === 'temporary' || pv.revealKind === 'proximity') &&
        viewerColor === 'black'
          ? 2
          : 0,
    },
    permanentlyRevealedTo: {
      red: pv.revealKind === 'permanent' && viewerColor === 'red',
      black: pv.revealKind === 'permanent' && viewerColor === 'black',
    },
    immobilizedTicksRemaining: pv.isImmobilized ? 2 : 0,
    traqueurMarkedTargetId:
      pv.character === 'traqueur' && pv.owner === viewerColor ? viewerMarkedTargetId : null,
    traqueurPursuitReady: pv.traqueurPursuitReadyVisible ?? false,
    arbaletrierCooldownTurnsRemaining: pv.arbaletrierCooldownTurnsVisible ?? 0,
  }));

  const visContext: VisibilityContext = {
    fogTurnsRemainingByOwner: {
      red: view.fogActiveByPlayer.red ? 2 : 0,
      black: view.fogActiveByPlayer.black ? 2 : 0,
    },
    viewerGuetteurReconKeys: computeGuetteurReconZoneKeys(pieces, viewerColor),
  };

  return { pieces, visContext };
}

export interface MatchPlayerHudMeta {
  readonly displayName: string;
  readonly eloRating: number | null;
  readonly avatarBadge: string;
  readonly avatarImage?: string | null;
}

export interface MatchPlayersMeta {
  readonly red: MatchPlayerHudMeta;
  readonly black: MatchPlayerHudMeta;
}

export interface CompactMoveItemMeta {
  readonly seq: number;
  readonly turnNumber: number;
  readonly actor: PlayerColor;
  readonly compactMove: string;
  readonly pieceTypeKnown: CharacterType | null;
  readonly pieceLabel: string;
  readonly isCapture: boolean;
  readonly isCard: boolean;
  readonly isAbility: boolean;
  readonly importantTag: string | null;
  readonly fullText: string;
  readonly timestampMs: number;
}

export interface PairedTurnRow {
  readonly turnNumber: number;
  readonly redMoves: readonly CompactMoveItemMeta[];
  readonly blackMoves: readonly CompactMoveItemMeta[];
  readonly latestSeq: number;
  readonly hasCapture: boolean;
}

const KNOWN_ROLE_REGEX_LIST: readonly { readonly id: CharacterType; readonly label: string; readonly regex: RegExp }[] = [
  { id: 'guetteur_h', label: 'Guetteur H', regex: /\bGuetteur\s*H\b/i },
  { id: 'guetteur_d', label: 'Guetteur D', regex: /\bGuetteur\s*D\b/i },
  { id: 'arbaletrier', label: 'Arbalétrier', regex: /\bArbal[ée]trier\b/i },
  { id: 'executeur', label: 'Exécuteur', regex: /\bEx[ée]cuteur\b/i },
  { id: 'traqueur', label: 'Traqueur', regex: /\bTraqueur\b/i },
  { id: 'berserker', label: 'Berserker', regex: /\bBerserker\b/i },
  { id: 'cavalier', label: 'Cavalier', regex: /\bCavalier\b/i },
  { id: 'assassin', label: 'Assassin', regex: /\bAssassin\b/i },
  { id: 'colosse', label: 'Colosse', regex: /\bColosse\b/i },
  { id: 'reine', label: 'Reine', regex: /\bReine\b/i },
  { id: 'soldat', label: 'Soldat', regex: /\bSoldat\b/i },
  { id: 'roi', label: 'Roi', regex: /\bRoi\b/i },
];

export function extractCompactMoveMeta(
  entry: ClientActionLogEntryView,
  visiblePieces: readonly {
    readonly owner: PlayerColor;
    readonly position: Coord;
    readonly character: CharacterType | null;
  }[] = [],
): CompactMoveItemMeta {
  const txt = entry.text;
  let pieceTypeKnown: CharacterType | null = null;
  let pieceLabel = 'Pion';
  for (const item of KNOWN_ROLE_REGEX_LIST) {
    if (item.regex.test(txt)) {
      pieceTypeKnown = item.id;
      pieceLabel = item.label;
      break;
    }
  }

  const coordMatches = txt.match(/\b[A-I][1-9]\b/g) ?? [];
  if (!pieceTypeKnown && coordMatches.length > 0 && visiblePieces.length > 0) {
    const destNot = coordMatches[coordMatches.length - 1]!;
    const matchedPiece = visiblePieces.find(
      (p) => p.owner === entry.actor && coordToNotation(p.position) === destNot,
    );
    if (matchedPiece && matchedPiece.character !== null) {
      pieceTypeKnown = matchedPiece.character;
      pieceLabel = CHARACTER_CATALOG[matchedPiece.character].name;
    }
  }
  const isCapture =
    entry.eventType === 'PIECE_CAPTURED' ||
    /élimine|abattue|capture|kamikaze|piège déclenché/i.test(txt);
  const isCard = entry.eventType === 'CARD_PLAYED' || Boolean(entry.cardNotification);
  const isAbility =
    entry.eventType === 'EFFECT_ACTIVATED' ||
    entry.eventType === 'PIECE_REVEALED' ||
    /Frappe traversante|Tir d’arbalète|Marquage|Poursuite|Rage|Bond|Saut|promu/i.test(txt);

  let compactMove = '';
  if (isCard && entry.cardNotification) {
    compactMove = `🃏 ${entry.cardNotification.cardName}`;
  } else if (/Marquage/i.test(txt) && coordMatches.length >= 1) {
    compactMove = `🎯 ${coordMatches[coordMatches.length - 1]}`;
  } else if (coordMatches.length >= 2) {
    const first = coordMatches[0]!;
    const last = coordMatches[coordMatches.length - 1]!;
    compactMove = `${first}${isCapture ? '×' : '→'}${last}`;
  } else if (coordMatches.length === 1) {
    compactMove = `${isCapture ? '⚔ ' : ''}${coordMatches[0]!}`;
  } else {
    compactMove = txt.length > 26 ? `${txt.slice(0, 24)}…` : txt;
  }

  let importantTag: string | null = null;
  if (/promu/i.test(txt)) importantTag = 'PROMU';
  else if (/Frappe traversante/i.test(txt)) importantTag = 'FRAPPE';
  else if (/Tir d’arbalète/i.test(txt)) importantTag = 'TIR';
  else if (/Marquage/i.test(txt)) importantTag = 'CIBLE';
  else if (/Rage/i.test(txt)) importantTag = 'RAGE';
  else if (/Bond|Saut/i.test(txt)) importantTag = 'SAUT';
  else if (isCard) importantTag = 'CARTE';
  else if (isCapture) importantTag = 'CAPT.';

  return {
    seq: entry.seq,
    turnNumber: entry.turnNumber,
    actor: entry.actor,
    compactMove,
    pieceTypeKnown,
    pieceLabel,
    isCapture,
    isCard,
    isAbility,
    importantTag,
    fullText: txt,
    timestampMs: entry.timestampMs,
  };
}

export function buildPairedTurnHistory(
  actionLog: readonly ClientActionLogEntryView[],
  visiblePieces: readonly {
    readonly owner: PlayerColor;
    readonly position: Coord;
    readonly character: CharacterType | null;
  }[] = [],
): readonly PairedTurnRow[] {
  const gameplayEntries = actionLog.filter(
    (entry) =>
      Boolean(entry.text && entry.text.trim().length > 0) &&
      !/confirmé le placement/i.test(entry.text) &&
      !/^Début de la partie/i.test(entry.text),
  );

  const rows: {
    turnNumber: number;
    red: CompactMoveItemMeta[];
    black: CompactMoveItemMeta[];
    latestSeq: number;
    hasCapture: boolean;
  }[] = [];

  for (let i = 0; i < gameplayEntries.length; i += 1) {
    const entry = gameplayEntries[i]!;
    const coords = entry.text.match(/\b[A-I][1-9]\b/g) ?? [];
    const destNot = coords.length > 0 ? coords[coords.length - 1]! : null;
    const squareModifiedLater =
      destNot !== null &&
      gameplayEntries.slice(i + 1).some((later) => {
        const laterCoords: readonly string[] = later.text.match(/\b[A-I][1-9]\b/g) ?? [];
        return laterCoords.includes(destNot);
      });

    const meta = extractCompactMoveMeta(
      entry,
      squareModifiedLater ? [] : visiblePieces,
    );
    let current = rows[rows.length - 1];

    if (
      !current ||
      (entry.actor === 'red' && current.black.length > 0)
    ) {
      current = {
        turnNumber: rows.length + 1,
        red: [],
        black: [],
        latestSeq: entry.seq,
        hasCapture: false,
      };
      rows.push(current);
    }

    if (entry.actor === 'red') {
      current.red.push(meta);
    } else {
      current.black.push(meta);
    }
    if (entry.seq > current.latestSeq) {
      current.latestSeq = entry.seq;
    }
    if (meta.isCapture) {
      current.hasCapture = true;
    }
  }

  return rows.map((r) => ({
    turnNumber: r.turnNumber,
    redMoves: r.red,
    blackMoves: r.black,
    latestSeq: r.latestSeq,
    hasCapture: r.hasCapture,
  }));
}

export interface GameBoardScreenProps {
  readonly mode: 'local' | 'online' | 'tutorial' | 'training_ai' | 'spectator';
  readonly aiDifficulty?: AiDifficulty;
  readonly trainingSituationTitle?: string | null;
  readonly initialLocalState?: ServerMatchState;
  readonly onlineView?: ClientMatchView | null;
  readonly onlineRoomId?: string | null;
  readonly onlinePrepRemainingSec?: number | null;
  readonly tutorialScenario?: TutorialScenarioSpec | null;
  readonly playersMeta?: MatchPlayersMeta;
  readonly settings: UserSettings;
  readonly onChangeTheme?: (themeId: ThemeId) => void;
  readonly onChangeVisualStyle?: (visualStyle: VisualStyleMode) => void;
  readonly onOnlineAction?: {
    readonly submitPlacement: (entries: readonly PlacementEntry[]) => void;
    readonly movePiece: (
      pieceId: string,
      destination: Coord,
      preferredKind?: MoveCandidateKind,
    ) => void;
    readonly markTraqueur?: (traqueurPieceId: string, targetEnemyPieceId: string) => void;
    readonly stopJump: () => void;
    readonly skipRage: () => void;
    readonly promoteSoldier: (chosen: CharacterType) => void;
    readonly playCard: (payload: CardPlayPayload) => void;
    readonly offerDraw: () => void;
    readonly resign: () => void;
  };
  readonly onMatchConcluded: (summary: {
    readonly winner: PlayerColor | 'draw';
    readonly perspectiveColor: PlayerColor;
    readonly reason: string;
    readonly turnsPlayed: number;
    readonly mode: string;
  }) => void;
  readonly onExitToMenu: () => void;
  readonly onNextTutorialStep?: () => void;
  readonly onSkipTutorial?: () => void;
  readonly onTutorialCompleted?: (scenarioId: string) => void;
}

function formatClockMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export const GameBoardScreen: React.FC<GameBoardScreenProps> = ({
  mode,
  aiDifficulty = 'medium',
  trainingSituationTitle = null,
  initialLocalState,
  onlineView,
  onlinePrepRemainingSec,
  tutorialScenario,
  playersMeta,
  settings,
  onChangeTheme,
  onChangeVisualStyle,
  onOnlineAction,
  onMatchConcluded,
  onExitToMenu,
  onNextTutorialStep,
  onSkipTutorial,
  onTutorialCompleted,
}) => {
  const [localState, setLocalState] = useState<ServerMatchState>(() =>
    initialLocalState
      ? initialLocalState
      : tutorialScenario
        ? tutorialScenario.createInitialState()
        : (() => {
            throw new Error('État local initial requis');
          })(),
  );

  const resetLocalTransientUiState = (nextMatchState: ServerMatchState) => {
    setLocalState(nextMatchState);
    setLocalPlacementTurn(
      nextMatchState.players.red.placementConfirmed && !nextMatchState.players.black.placementConfirmed
        ? 'black'
        : 'red',
    );
    setPrivacyCurtainFor(null);
    setStagedPlacement([]);
    setSelectedBrushCharacter('soldat');
    setLocalPrepSecondsLeft(nextMatchState.ruleset.prepDurationSeconds ?? 90);
    setSelectedSquare(null);
    setInspectedSquare(null);
    setActiveCardInUse(null);
    setConfirmingCard(null);
    setCardSourcePieceId(null);
    setSelectedGraveyardPieceId(null);
    setEspionageSelectedIds([]);
    setTraqueurMarkModePieceId(null);
    setPendingMoveDisambiguation(null);
    setStatusError(null);
    setInspectedLogSeq(null);
    setConfirmingResign(false);
    setPendingImportantConfirm(null);
    setActiveOpponentCardAlert(null);
    setActiveNewCardAlert(null);
    setHighlightedNewCardKey(null);
    setShowMatchStartBanner(false);
    setRecentlyMarkedCoord(null);
    setTacticalToast(null);
    setAnnotationsByPlayer(createInitialAnnotationsByPlayer());
    setAnnotationModeActive(false);
    setPendingArrowStart(null);
    emittedMatchConcludedRef.current = null;
  };

  const handleRestartLocalMatch = () => {
    if (mode === 'tutorial' && tutorialScenario) {
      resetLocalTransientUiState(tutorialScenario.createInitialState());
      return;
    }
    if (mode === 'training_ai') {
      const freshAi = trainingSituationTitle && initialLocalState
        ? initialLocalState
        : createAiTrainingMatch(aiDifficulty, true);
      resetLocalTransientUiState(freshAi);
      playTacticalSfx('menu');
      return;
    }
    if (mode === 'local') {
      const freshLocal = createMatchState(`local-${Date.now()}`, 'local', localState.ruleset);
      resetLocalTransientUiState(freshLocal);
      playTacticalSfx('menu');
    }
  };

  useEffect(() => {
    if (initialLocalState && mode !== 'tutorial') {
      resetLocalTransientUiState(initialLocalState);
    }
  }, [initialLocalState, mode]);

  // Reset state when switching tutorial scenarios
  useEffect(() => {
    if (mode === 'tutorial' && tutorialScenario) {
      resetLocalTransientUiState(tutorialScenario.createInitialState());
      setShowTutorialHints(false);
      emittedTutorialCompletionRef.current = null;
    }
  }, [mode, tutorialScenario]);

  // Local mode active viewer & privacy curtain (§12.1)
  const [localPlacementTurn, setLocalPlacementTurn] = useState<PlayerColor>('red');
  const [privacyCurtainFor, setPrivacyCurtainFor] = useState<PlayerColor | null>(null);
  const [stagedPlacement, setStagedPlacement] = useState<PlacementEntry[]>([]);
  const [selectedBrushCharacter, setSelectedBrushCharacter] = useState<CharacterType>('soldat');
  const [localPrepSecondsLeft, setLocalPrepSecondsLeft] = useState<number>(
    initialLocalState?.ruleset.prepDurationSeconds ?? 90,
  );

  // Board interaction states
  const [selectedSquare, setSelectedSquare] = useState<Coord | null>(null);
  const [inspectedSquare, setInspectedSquare] = useState<Coord | null>(null);
  const [traqueurMarkModePieceId, setTraqueurMarkModePieceId] = useState<string | null>(null);
  const [pendingMoveDisambiguation, setPendingMoveDisambiguation] = useState<{
    readonly pieceId: string;
    readonly destination: Coord;
    readonly candidates: readonly MoveCandidate[];
    readonly isCaptureTarget: boolean;
  } | null>(null);
  const [activeCardInUse, setActiveCardInUse] = useState<CardType | null>(null);
  const [confirmingCard, setConfirmingCard] = useState<CardType | null>(null);
  const [cardSourcePieceId, setCardSourcePieceId] = useState<string | null>(null);
  const [selectedGraveyardPieceId, setSelectedGraveyardPieceId] = useState<string | null>(null);
  const [espionageSelectedIds, setEspionageSelectedIds] = useState<string[]>([]);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [showInGameRulesModal, setShowInGameRulesModal] = useState<boolean>(false);
  const [showTutorialHints, setShowTutorialHints] = useState<boolean>(false);
  const [dismissedContextualIds, setDismissedContextualIds] = useState<string[]>(() =>
    loadDismissedContextualTips(),
  );
  const emittedTutorialCompletionRef = useRef<string | null>(null);
  const emittedMatchConcludedRef = useRef<string | null>(null);
  const onMatchConcludedRef = useRef(onMatchConcluded);
  onMatchConcludedRef.current = onMatchConcluded;
  const onTutorialCompletedRef = useRef(onTutorialCompleted);
  onTutorialCompletedRef.current = onTutorialCompleted;
  const [showCardHistoryModal, setShowCardHistoryModal] = useState<boolean>(false);
  const [confirmingResign, setConfirmingResign] = useState<boolean>(false);
  const [pendingImportantConfirm, setPendingImportantConfirm] = useState<'draw' | 'exit' | 'restart' | null>(null);
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawerTab>('none');
  const [activeOpponentCardAlert, setActiveOpponentCardAlert] =
    useState<CardNotificationView | null>(null);
  const [lastSeenCardAlertId, setLastSeenCardAlertId] = useState<string | null>(null);

  // Feature 1: Own Newly Obtained Card Indicator
  const [activeNewCardAlert, setActiveNewCardAlert] =
    useState<CardDrawNotificationView | null>(null);
  const [highlightedNewCardKey, setHighlightedNewCardKey] = useState<string | null>(null);
  const seenCardDrawKeysRef = useRef<Set<string>>(new Set());
  const drawMountTimeRef = useRef<number>(Date.now());

  // Feature 2: Match-start transition banner when both placements complete
  const [showMatchStartBanner, setShowMatchStartBanner] = useState<boolean>(false);

  // Feature 3: Strictly personal tactical annotations (isolated per viewerColor)
  const [annotationsByPlayer, setAnnotationsByPlayer] = useState<
    Record<PlayerColor, PersonalBoardAnnotations>
  >(() => createInitialAnnotationsByPlayer());
  const [annotationModeActive, setAnnotationModeActive] = useState<boolean>(false);
  const [annotationTool, setAnnotationTool] = useState<AnnotationTool>('arrow');
  const [activeAnnotationColor, setActiveAnnotationColor] = useState<AnnotationColor>('red');
  const [pendingArrowStart, setPendingArrowStart] = useState<Coord | null>(null);
  const [autoClearAnnotationsOnMove, setAutoClearAnnotationsOnMove] = useState<boolean>(false);
  const [rightPanelTab, setRightPanelTab] = useState<'match' | 'history' | 'help'>('match');
  const [tabletSideTab, setTabletSideTab] = useState<'piece' | 'cards' | 'match' | 'history' | 'help'>('match');
  const [annotationsOpen, setAnnotationsOpen] = useState<boolean>(false);
  const [rightHelpQuery, setRightHelpQuery] = useState<string>('');

  // Feature 4: Left Move History Panel (collapsible + auto-scroll + historical inspection + export) (§4, §10.D)
  const [leftHistoryOpen, setLeftHistoryOpen] = useState<boolean>(
    settings.showMoveHistory ?? true,
  );
  const [inspectedLogSeq, setInspectedLogSeq] = useState<number | null>(null);
  const leftHistoryScrollRef = useRef<HTMLDivElement | null>(null);

  // Feature 5: Direct Traqueur target-lock visual burst & discrete tactical notifications (§5, §6, §8)
  const [recentlyMarkedCoord, setRecentlyMarkedCoord] = useState<Coord | null>(null);
  const [tacticalToast, setTacticalToast] = useState<{
    readonly id: string;
    readonly kind: 'action' | 'capture' | 'turn' | 'ability' | 'end';
    readonly text: string;
  } | null>(null);
  const [spectatorAutoPlay, setSpectatorAutoPlay] = useState<boolean>(true);

  useEffect(() => {
    setLeftHistoryOpen(settings.showMoveHistory ?? true);
  }, [settings.showMoveHistory]);

  // Determine current viewer color and projected view
  const viewerColor: PlayerColor = useMemo(() => {
    if (mode === 'online' && onlineView) {
      return onlineView.viewerColor;
    }
    if (mode === 'tutorial' || mode === 'training_ai' || mode === 'spectator') {
      return 'red';
    }
    if (localState.phase === 'placement') {
      return localPlacementTurn;
    }
    return localState.turn.activePlayer;
  }, [mode, onlineView, localState.phase, localState.turn.activePlayer, localPlacementTurn]);

  const view: ClientMatchView = useMemo(() => {
    if (mode === 'online' && onlineView) {
      return onlineView;
    }
    if (mode === 'spectator') {
      return projectMatchStateForSpectator(localState);
    }
    return projectMatchStateForViewer(localState, viewerColor);
  }, [mode, onlineView, localState, viewerColor]);

  const ownPlacementConfirmed = view.placementStatus.ownConfirmed;
  const effectiveStagedPlacement = useMemo(
    () =>
      ownPlacementConfirmed && view.ownConfirmedPlacement.length > 0
        ? view.ownConfirmedPlacement
        : stagedPlacement,
    [ownPlacementConfirmed, view.ownConfirmedPlacement, stagedPlacement],
  );
  const currentViewerAnnotations = annotationsByPlayer[viewerColor];
  const currentViewerAnnotationCount = countPersonalAnnotations(currentViewerAnnotations);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 1041px)');
    const syncDesktopRightTab = () => {
      if (mq.matches) {
        setTabletSideTab((curr) => (curr === 'piece' || curr === 'cards' ? rightPanelTab : curr));
      }
    };
    syncDesktopRightTab();
    mq.addEventListener?.('change', syncDesktopRightTab);
    return () => {
      mq.removeEventListener?.('change', syncDesktopRightTab);
    };
  }, [rightPanelTab]);

  // Detect new opponent card notification and display high-visibility animated alert (§2.2 - §2.4)
  useEffect(() => {
    if (mode === 'local' && privacyCurtainFor !== null) {
      return;
    }
    const opponentCards = view.cardNotifications.filter((n) => n.actor !== viewerColor);
    if (opponentCards.length === 0) {
      return;
    }
    const latest = opponentCards[opponentCards.length - 1]!;
    if (latest.id !== lastSeenCardAlertId) {
      setLastSeenCardAlertId(latest.id);
      setActiveOpponentCardAlert(latest);
      playTacticalSfx('card');
    }
  }, [view.cardNotifications, viewerColor, lastSeenCardAlertId, mode, privacyCurtainFor]);

  // Auto-fade opponent card notification after 9 seconds while keeping manual close available
  useEffect(() => {
    if (!activeOpponentCardAlert) {
      return;
    }
    const timer = setTimeout(() => {
      setActiveOpponentCardAlert((curr) =>
        curr?.id === activeOpponentCardAlert.id ? null : curr,
      );
    }, 9000);
    return () => clearTimeout(timer);
  }, [activeOpponentCardAlert]);

  // Feature 1: Detect new card drawn into own hand & trigger immediate notification + glow highlight
  useEffect(() => {
    if (mode === 'local' && privacyCurtainFor !== null) {
      return;
    }
    const latestDraw = view.ownLastCardDraw;
    if (!latestDraw) {
      return;
    }
    const uniqueKey = `${view.matchId}:${viewerColor}:${latestDraw.id}`;
    if (seenCardDrawKeysRef.current.has(uniqueKey)) {
      return;
    }
    seenCardDrawKeysRef.current.add(uniqueKey);

    // Avoid flashing stale historical draws upon late reconnect in online games
    if (mode !== 'local' && latestDraw.timestampMs < drawMountTimeRef.current - 8000) {
      return;
    }

    setActiveNewCardAlert(latestDraw);
    const matchingIdx = view.ownHand.lastIndexOf(latestDraw.card);
    if (matchingIdx !== -1) {
      setHighlightedNewCardKey(`${latestDraw.card}-${matchingIdx}`);
    }
    playTacticalSfx('card');
  }, [
    view.matchId,
    view.ownLastCardDraw,
    view.ownHand,
    viewerColor,
    mode,
    privacyCurtainFor,
  ]);

  useEffect(() => {
    if (!activeNewCardAlert) {
      return;
    }
    const timer = setTimeout(() => {
      setActiveNewCardAlert((curr) => (curr?.id === activeNewCardAlert.id ? null : curr));
    }, 6500);
    return () => clearTimeout(timer);
  }, [activeNewCardAlert]);

  useEffect(() => {
    if (!highlightedNewCardKey) {
      return;
    }
    const timer = setTimeout(() => {
      setHighlightedNewCardKey(null);
    }, 7000);
    return () => clearTimeout(timer);
  }, [highlightedNewCardKey]);

  // Feature 2: Detect transition from placement -> playing (both players confirmed)
  const prevPhaseRef = useRef(view.phase);
  useEffect(() => {
    if (prevPhaseRef.current === 'placement' && view.phase === 'playing') {
      setShowMatchStartBanner(true);
    }
    prevPhaseRef.current = view.phase;
  }, [view.phase]);

  useEffect(() => {
    if (!showMatchStartBanner) {
      return;
    }
    const timer = setTimeout(() => setShowMatchStartBanner(false), 5000);
    return () => clearTimeout(timer);
  }, [showMatchStartBanner]);

  // Keep tactical touch interaction cleanly reset across local player transitions
  useEffect(() => {
    if (privacyCurtainFor !== null) {
      setPendingArrowStart(null);
      setAnnotationModeActive(false);
      setTraqueurMarkModePieceId(null);
      setPendingMoveDisambiguation(null);
    }
  }, [privacyCurtainFor]);

  const handleUpsertPersonalArrow = (from: Coord, to: Coord) => {
    setAnnotationsByPlayer((prev) => ({
      ...prev,
      [viewerColor]: toggleOrUpsertArrow(prev[viewerColor], from, to, activeAnnotationColor),
    }));
  };

  const handleTogglePersonalSquareMark = (coord: Coord) => {
    setAnnotationsByPlayer((prev) => ({
      ...prev,
      [viewerColor]: toggleOrReplaceSquareMark(prev[viewerColor], coord, activeAnnotationColor),
    }));
  };

  const handleRemovePersonalArrow = (arrowId: string) => {
    setAnnotationsByPlayer((prev) => ({
      ...prev,
      [viewerColor]: removeArrowById(prev[viewerColor], arrowId),
    }));
  };

  const handleClearViewerAnnotations = () => {
    setPendingArrowStart(null);
    setAnnotationsByPlayer((prev) => ({
      ...prev,
      [viewerColor]: clearAllPersonalAnnotations(),
    }));
  };

  const maybeAutoClearViewerAnnotations = () => {
    if (!autoClearAnnotationsOnMove) {
      return;
    }
    setPendingArrowStart(null);
    setAnnotationsByPlayer((prev) => ({
      ...prev,
      [viewerColor]: clearAllPersonalAnnotations(),
    }));
  };

  // Local preparation countdown timer (§3.2) — separated tick from state transition to avoid React 18 state-updater side effects
  useEffect(() => {
    if (mode !== 'local' || localState.phase !== 'placement' || privacyCurtainFor !== null) {
      return;
    }
    const id = setInterval(() => {
      setLocalPrepSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [mode, localState.phase, localPlacementTurn, privacyCurtainFor]);

  useEffect(() => {
    if (
      mode !== 'local' ||
      localState.phase !== 'placement' ||
      privacyCurtainFor !== null ||
      localPrepSecondsLeft > 0
    ) {
      return;
    }
    const completed = autoCompletePlacement(localPlacementTurn, stagedPlacement);
    handleConfirmPlacementEntries(completed);
    setLocalPrepSecondsLeft(localState.ruleset.prepDurationSeconds ?? 90);
  }, [
    mode,
    localState.phase,
    localState.ruleset.prepDurationSeconds,
    localPlacementTurn,
    privacyCurtainFor,
    localPrepSecondsLeft,
    stagedPlacement,
  ]);

  // Local playing dual chess clock ticker (§11)
  useEffect(() => {
    if (
      (mode !== 'local' && mode !== 'training_ai' && mode !== 'spectator') ||
      localState.phase !== 'playing' ||
      privacyCurtainFor !== null
    ) {
      return;
    }
    const id = setInterval(() => {
      setLocalState((prev) => tickMatchClock(prev, Date.now()));
    }, 500);
    return () => clearInterval(id);
  }, [mode, localState.phase, privacyCurtainFor]);

  // Smooth turn change sound & discrete notification (§6, §7, §8)
  const prevTurnKeyRef = useRef<string>(`${view.turn.turnNumber}:${view.turn.activePlayer}`);
  useEffect(() => {
    const nextKey = `${view.turn.turnNumber}:${view.turn.activePlayer}`;
    if (prevTurnKeyRef.current !== nextKey && view.phase === 'playing') {
      prevTurnKeyRef.current = nextKey;
      playTacticalSfx('turn');
      if (mode !== 'local' || privacyCurtainFor === null) {
        const isYours = view.turn.activePlayer === viewerColor;
        setTacticalToast({
          id: `turn-${nextKey}`,
          kind: 'turn',
          text:
            mode === 'spectator'
              ? `Tour #${view.turn.turnNumber} — Camp ${view.turn.activePlayer === 'red' ? 'Rouge 🔴' : 'Noir ⚫'}`
              : isYours
                ? `🟢 Tour #${view.turn.turnNumber} — À vous de jouer (${view.turn.remainingActions} PA)`
                : mode === 'training_ai'
                  ? `🤖 Tour #${view.turn.turnNumber} — L’IA (${AI_DIFFICULTY_CATALOG[aiDifficulty].label}) réfléchit…`
                  : `⏳ Tour #${view.turn.turnNumber} — Tour de votre adversaire`,
        });
      }
    }
  }, [view.turn.turnNumber, view.turn.activePlayer, view.turn.remainingActions, view.phase, viewerColor, mode, privacyCurtainFor, aiDifficulty]);

  useEffect(() => {
    if (!tacticalToast) return;
    const t = setTimeout(() => {
      setTacticalToast((curr) => (curr?.id === tacticalToast.id ? null : curr));
    }, 3400);
    return () => clearTimeout(t);
  }, [tacticalToast]);

  useEffect(() => {
    if (!recentlyMarkedCoord) return;
    const t = setTimeout(() => setRecentlyMarkedCoord(null), 1700);
    return () => clearTimeout(t);
  }, [recentlyMarkedCoord]);

  // Auto-scroll left move history to the latest move whenever actionLog grows (§4)
  useEffect(() => {
    if (leftHistoryScrollRef.current && inspectedLogSeq === null) {
      leftHistoryScrollRef.current.scrollTop = leftHistoryScrollRef.current.scrollHeight;
    }
  }, [view.actionLog.length, inspectedLogSeq]);

  // AI opponent automatic turn execution in Training Mode (§10.A)
  useEffect(() => {
    if (
      mode !== 'training_ai' ||
      localState.phase !== 'playing' ||
      localState.turn.activePlayer !== 'black'
    ) {
      return;
    }
    const delay = AI_DIFFICULTY_CATALOG[aiDifficulty]?.thinkDelayMs ?? 500;
    const timer = setTimeout(() => {
      setLocalState((prev) => {
        if (prev.phase !== 'playing' || prev.turn.activePlayer !== 'black') {
          return prev;
        }
        try {
          return executeAiTurnStep(prev, aiDifficulty, Date.now());
        } catch (err) {
          console.error('[BLIND WAR AI] Erreur interceptée durant le tour IA :', err);
          return prev;
        }
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [
    mode,
    aiDifficulty,
    localState.phase,
    localState.turn.activePlayer,
    localState.turn.remainingActions,
    localState.turn.pendingCavalierJumpPieceId,
    localState.turn.pendingBerserkerRagePieceId,
    localState.turn.pendingPromotionPieceId,
    localState.actionLog.length,
  ]);

  // Spectator live AI-vs-AI simulation step when observing offline (§10.C)
  useEffect(() => {
    if (
      mode !== 'spectator' ||
      Boolean(onlineView) ||
      !spectatorAutoPlay ||
      localState.phase !== 'playing'
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setLocalState((prev) => {
        if (prev.phase !== 'playing') return prev;
        try {
          return executeAiTurnStep(prev, aiDifficulty, Date.now());
        } catch (err) {
          console.error('[BLIND WAR Spectator] Erreur interceptée :', err);
          return prev;
        }
      });
    }, 680);
    return () => clearTimeout(timer);
  }, [
    mode,
    onlineView,
    spectatorAutoPlay,
    aiDifficulty,
    localState.phase,
    localState.turn.activePlayer,
    localState.actionLog.length,
  ]);

  // Trigger conclusion callback when match ends (except in tutorial where we show lesson victory banner)
  useEffect(() => {
    if (mode === 'tutorial' || mode === 'spectator') {
      return;
    }
    if (view.phase === 'finished' && view.winner && view.outcomeReason) {
      const conclusionKey = `${view.matchId}:${view.winner}:${view.outcomeReason}`;
      if (emittedMatchConcludedRef.current === conclusionKey) {
        return;
      }
      emittedMatchConcludedRef.current = conclusionKey;
      playTacticalSfx(
        mode === 'local'
          ? view.winner === 'draw'
            ? 'alert'
            : 'victory'
          : view.winner === viewerColor || view.winner === 'draw'
            ? 'victory'
            : 'defeat',
      );
      onMatchConcludedRef.current({
        winner: view.winner,
        perspectiveColor: viewerColor,
        reason: view.outcomeReason,
        turnsPlayed: view.turn.turnNumber,
        mode: view.mode,
      });
    }
  }, [view.matchId, view.phase, view.winner, view.outcomeReason, mode, viewerColor, view.turn.turnNumber, view.mode]);

  const tutorialCompleted = useMemo(() => {
    if (mode !== 'tutorial' || !tutorialScenario) return false;
    return tutorialScenario.checkCompleted(localState);
  }, [mode, tutorialScenario, localState]);

  useEffect(() => {
    if (mode === 'tutorial' && tutorialScenario && tutorialCompleted) {
      if (emittedTutorialCompletionRef.current === tutorialScenario.id) {
        return;
      }
      emittedTutorialCompletionRef.current = tutorialScenario.id;
      markTutorialScenarioCompleted(tutorialScenario.id);
      onTutorialCompletedRef.current?.(tutorialScenario.id);
    }
  }, [mode, tutorialScenario, tutorialCompleted]);

  // Smoothly advance opponent turn in interactive multi-turn tutorial lessons
  useEffect(() => {
    if (
      mode !== 'tutorial' ||
      !tutorialScenario ||
      localState.phase !== 'playing' ||
      localState.turn.activePlayer !== 'black' ||
      tutorialCompleted
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setLocalState((prev) => {
        if (prev.phase !== 'playing' || prev.turn.activePlayer !== 'black') {
          return prev;
        }
        return (
          (tutorialScenario.stepOpponentTurn
            ? tutorialScenario.stepOpponentTurn(prev)
            : runDefaultTutorialOpponentStep(prev)) ?? prev
        );
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [mode, tutorialScenario, localState.phase, localState.turn.activePlayer, tutorialCompleted]);

  const placedCounts = useMemo(
    () => countCharacters(effectiveStagedPlacement.map((e) => e.character)),
    [effectiveStagedPlacement],
  );

  const handleConfirmPlacementEntries = (entriesToSubmit: readonly PlacementEntry[]) => {
    setStatusError(null);
    if (ownPlacementConfirmed) {
      setStatusError('Votre placement a déjà été validé et verrouillé.');
      return;
    }
    try {
      if (mode === 'online' && onOnlineAction) {
        onOnlineAction.submitPlacement(entriesToSubmit);
        playTacticalSfx('ability');
        return;
      }

      const prevPlayer = localPlacementTurn;
      let nextState = submitPlayerPlacement(localState, prevPlayer, entriesToSubmit, Date.now());
      if (mode === 'training_ai' && nextState.phase === 'placement') {
        const aiEntries = chooseAiPlacement('black', aiDifficulty);
        nextState = submitPlayerPlacement(nextState, 'black', aiEntries, Date.now());
      }
      setLocalState(nextState);
      setStagedPlacement([]);
      playTacticalSfx('ability');

      if (mode === 'local') {
        if (prevPlayer === 'red' && nextState.phase === 'placement') {
          setLocalPlacementTurn('black');
          setLocalPrepSecondsLeft(localState.ruleset.prepDurationSeconds);
          setPrivacyCurtainFor('black');
        } else if (nextState.phase === 'playing') {
          setPrivacyCurtainFor('red');
        }
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Placement invalide');
      playTacticalSfx('alert');
    }
  };

  const selectedOwnPieceView = useMemo(() => {
    if (
      mode === 'spectator' ||
      view.phase !== 'playing' ||
      !selectedSquare ||
      view.turn.activePlayer !== viewerColor
    ) {
      return null;
    }
    return (
      view.pieces.find(
        (p) =>
          p.position.row === selectedSquare.row &&
          p.position.col === selectedSquare.col &&
          p.owner === viewerColor,
      ) ?? null
    );
  }, [mode, view.phase, view.pieces, view.turn.activePlayer, selectedSquare, viewerColor]);

  // Compute legal moves for the currently selected piece (stays active alongside Traqueur direct target selection)
  const highlightedMoves: readonly MoveCandidate[] = useMemo(() => {
    if (
      view.phase !== 'playing' ||
      !selectedOwnPieceView ||
      activeCardInUse !== null
    ) {
      return [];
    }

    const { pieces: pseudoServerPieces, visContext } = buildPseudoServerPiecesAndContext(
      view,
      viewerColor,
    );
    const selectedPseudo = pseudoServerPieces.find((p) => p.id === selectedOwnPieceView.id);
    if (!selectedPseudo) return [];

    if (view.turn.pendingCavalierJumpPieceId) {
      if (view.turn.pendingCavalierJumpPieceId !== selectedPseudo.id) return [];
      return generateCavalierJumpCandidates(selectedPseudo, pseudoServerPieces, visContext);
    }

    if (view.turn.pendingBerserkerRagePieceId) {
      if (view.turn.pendingBerserkerRagePieceId !== selectedPseudo.id) return [];
      return generateMoveCandidatesForPiece(selectedPseudo, pseudoServerPieces, visContext, true);
    }

    return generateMoveCandidatesForPiece(selectedPseudo, pseudoServerPieces, visContext, false);
  }, [view, selectedOwnPieceView, activeCardInUse, viewerColor]);

  // Compute legal enemy pieces markable by the currently selected Traqueur (§3.3 & §5 Direct Board Interaction)
  const traqueurMarkTargets = useMemo(() => {
    if (
      view.phase !== 'playing' ||
      !selectedOwnPieceView ||
      selectedOwnPieceView.character !== 'traqueur' ||
      activeCardInUse !== null ||
      view.turn.pendingCavalierJumpPieceId ||
      view.turn.pendingBerserkerRagePieceId ||
      view.turn.pendingPromotionPieceId
    ) {
      return [];
    }
    const { pieces: pseudoServerPieces, visContext } = buildPseudoServerPiecesAndContext(
      view,
      viewerColor,
    );
    const selectedPseudo = pseudoServerPieces.find((p) => p.id === selectedOwnPieceView.id);
    if (!selectedPseudo) return [];
    return generateTraqueurMarkCandidates(selectedPseudo, pseudoServerPieces, visContext);
  }, [view, selectedOwnPieceView, activeCardInUse, viewerColor]);

  // Automatically highlight markable targets on the board as soon as the Traqueur is selected (§5)
  const highlightedTraqueurMarkCoords: readonly Coord[] = useMemo(() => {
    if (!selectedOwnPieceView || selectedOwnPieceView.character !== 'traqueur') {
      return [];
    }
    return traqueurMarkTargets
      .map((t) => t.position)
      .filter((c): c is Coord => c !== null);
  }, [selectedOwnPieceView, traqueurMarkTargets]);

  const activeContextualTip = useMemo(() => {
    if (mode === 'tutorial') {
      return null;
    }
    return selectContextualTip({
      view,
      selectedPiece: selectedOwnPieceView,
      dismissedIds: dismissedContextualIds,
      enabled: settings.enableContextualTutorials,
    });
  }, [
    mode,
    view,
    selectedOwnPieceView,
    dismissedContextualIds,
    settings.enableContextualTutorials,
  ]);

  // Compute valid target squares when a card is active
  const highlightedCardSquares: readonly Coord[] = useMemo(() => {
    if (view.phase !== 'playing' || !activeCardInUse) {
      return [];
    }

    const { pieces: pseudoServerPieces, visContext } = buildPseudoServerPiecesAndContext(
      view,
      viewerColor,
    );

    if (
      activeCardInUse === 'kamikaze' ||
      activeCardInUse === 'invincibilite' ||
      activeCardInUse === 'protection' ||
      activeCardInUse === 'contre_espionnage'
    ) {
      return view.pieces
        .filter((pv) => {
          if (pv.owner !== viewerColor || !pv.character) return false;
          if (!isCardAllowedOnCharacter(activeCardInUse, pv.character)) return false;
          if (activeCardInUse === 'kamikaze' && pv.hasKamikazeVisible) return false;
          if (activeCardInUse === 'protection' && pv.isProtectedVisible) return false;
          return true;
        })
        .map((pv) => pv.position);
    }

    if (activeCardInUse === 'sacrifice') {
      return view.pieces
        .filter((pv) => pv.owner === viewerColor && pv.character === 'soldat')
        .map((pv) => pv.position);
    }

    if (
      activeCardInUse === 'revelation_temporaire' ||
      activeCardInUse === 'revelation_permanente' ||
      activeCardInUse === 'espionnage'
    ) {
      return view.pieces
        .filter((pv) => pv.owner !== viewerColor)
        .map((pv) => pv.position);
    }

    if (activeCardInUse === 'teleportation' && cardSourcePieceId) {
      const src = pseudoServerPieces.find((p) => p.id === cardSourcePieceId);
      return src ? generateTeleportCandidatesForPiece(src, pseudoServerPieces) : [];
    }

    if (activeCardInUse === 'retreat' && cardSourcePieceId) {
      const src = pseudoServerPieces.find((p) => p.id === cardSourcePieceId);
      return src
        ? generateRetreatCandidatesForPiece(src, pseudoServerPieces, visContext).map((m) => m.to)
        : [];
    }

    if (activeCardInUse === 'resurrection' || activeCardInUse === 'recrutement') {
      const backRow = getOwnEdgeRow(viewerColor);
      const occupied = new Set(view.pieces.map((p) => coordKey(p.position)));
      const coords: Coord[] = [];
      for (let col = 0; col < 9; col += 1) {
        const c = { row: backRow, col };
        if (!occupied.has(coordKey(c))) {
          coords.push(c);
        }
      }
      return coords;
    }

    if (activeCardInUse === 'piege') {
      const occupied = new Set(view.pieces.map((p) => coordKey(p.position)));
      const traps = new Set(view.ownTraps.map(coordKey));
      const coords: Coord[] = [];
      for (let row = 0; row < 9; row += 1) {
        for (let col = 0; col < 9; col += 1) {
          const c = { row, col };
          if (!occupied.has(coordKey(c)) && !traps.has(coordKey(c))) {
            coords.push(c);
          }
        }
      }
      return coords;
    }

    return [];
  }, [view, activeCardInUse, cardSourcePieceId, viewerColor]);

  const dispatchCardPlay = (payload: CardPlayPayload) => {
    setStatusError(null);
    try {
      if (mode === 'online' && onOnlineAction) {
        onOnlineAction.playCard(payload);
      } else {
        const prevTurnPlayer = localState.turn.activePlayer;
        const next = playCard(localState, viewerColor, payload, Date.now());
        setLocalState(next);
        if (
          mode === 'local' &&
          next.phase === 'playing' &&
          next.turn.activePlayer !== prevTurnPlayer
        ) {
          setPrivacyCurtainFor(next.turn.activePlayer);
        }
      }
      playTacticalSfx('card');
      setActiveCardInUse(null);
      setConfirmingCard(null);
      setCardSourcePieceId(null);
      setSelectedGraveyardPieceId(null);
      setEspionageSelectedIds([]);
      setTraqueurMarkModePieceId(null);
      setPendingMoveDisambiguation(null);
      setSelectedSquare(null);
      setMobileDrawer('none');
      maybeAutoClearViewerAnnotations();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Impossible de jouer cette carte');
    }
  };

  const dispatchPieceMove = (
    pieceId: string,
    destination: Coord,
    preferredKind: MoveCandidateKind | undefined,
    isCaptureTarget: boolean,
  ) => {
    setStatusError(null);
    setPendingMoveDisambiguation(null);
    setTraqueurMarkModePieceId(null);
    try {
      if (mode === 'online' && onOnlineAction) {
        onOnlineAction.movePiece(pieceId, destination, preferredKind);
        setInspectedSquare(destination);
      } else {
        const prevPlayer = localState.turn.activePlayer;
        const next = executePieceMove(
          localState,
          viewerColor,
          pieceId,
          destination,
          Date.now(),
          Math.random,
          preferredKind,
        );
        setLocalState(next);
        setInspectedSquare(destination);
        if (next.turn.pendingCavalierJumpPieceId || next.turn.pendingBerserkerRagePieceId) {
          setSelectedSquare(destination);
        } else {
          setSelectedSquare(null);
        }
        if (
          mode === 'local' &&
          next.phase === 'playing' &&
          next.turn.activePlayer !== prevPlayer
        ) {
          setPrivacyCurtainFor(next.turn.activePlayer);
        }
      }
      maybeAutoClearViewerAnnotations();
      const sfxKind =
        preferredKind === 'piercing_strike' || preferredKind === 'crossbow_shot'
          ? 'ability'
          : isCaptureTarget
            ? 'capture'
            : 'move';
      playTacticalSfx(sfxKind);
      setTacticalToast({
        id: `move-${Date.now()}`,
        kind: isCaptureTarget || preferredKind === 'piercing_strike' || preferredKind === 'crossbow_shot' ? 'capture' : 'action',
        text:
          preferredKind === 'piercing_strike'
            ? `⚡ Frappe traversante en ${coordToNotation(destination)}`
            : preferredKind === 'crossbow_shot'
              ? `🏹 Tir d’arbalète en ${coordToNotation(destination)}`
              : isCaptureTarget
                ? `⚔️ Attaque exécutée vers ${coordToNotation(destination)}`
                : `♟️ Déplacement vers ${coordToNotation(destination)}`,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Déplacement refusé');
      playTacticalSfx('alert');
    }
  };

  const handleExecuteTraqueurMark = (
    traqueurPieceId: string,
    targetEnemyPieceId: string,
    targetCoord?: Coord,
  ) => {
    setStatusError(null);
    try {
      if (mode === 'online' && onOnlineAction?.markTraqueur) {
        onOnlineAction.markTraqueur(traqueurPieceId, targetEnemyPieceId);
      } else {
        const next = markTraqueurTarget(
          localState,
          viewerColor,
          traqueurPieceId,
          targetEnemyPieceId,
          Date.now(),
        );
        setLocalState(next);
      }
      setTraqueurMarkModePieceId(null);
      if (targetCoord) {
        setRecentlyMarkedCoord(targetCoord);
      }
      playTacticalSfx('ability');
      setTacticalToast({
        id: `mark-${Date.now()}`,
        kind: 'ability',
        text: `🎯 Cible marquée par le Traqueur (0 PA)${targetCoord ? ` en ${coordToNotation(targetCoord)}` : ''} — Poursuite (jusqu’à 4 cases) active !`,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Marquage impossible');
      playTacticalSfx('alert');
    }
  };

  const handleBoardSquareClick = (coord: Coord) => {
    setStatusError(null);

    // 0. Personal Tactical Annotation Mode: never triggers game actions, piece moves, or cards
    if (annotationModeActive) {
      if (annotationTool === 'erase') {
        setAnnotationsByPlayer((prev) => ({
          ...prev,
          [viewerColor]: eraseAnnotationsAtSquare(prev[viewerColor], coord),
        }));
        setPendingArrowStart(null);
        return;
      }
      if (annotationTool === 'square') {
        handleTogglePersonalSquareMark(coord);
        setPendingArrowStart(null);
        return;
      }
      if (!pendingArrowStart) {
        setPendingArrowStart(coord);
        return;
      }
      if (pendingArrowStart.row === coord.row && pendingArrowStart.col === coord.col) {
        setPendingArrowStart(null);
        return;
      }
      handleUpsertPersonalArrow(pendingArrowStart, coord);
      setPendingArrowStart(null);
      return;
    }

    // 1. Preparation Phase: place or remove piece in own 3-row zone
    if (view.phase === 'placement') {
      if (ownPlacementConfirmed) {
        setStatusError(
          `Placement validé et verrouillé : en attente de la validation de votre adversaire.`,
        );
        return;
      }
      if (!isInPlacementZone(viewerColor, coord)) {
        setStatusError(`Placez vos pièces uniquement dans vos 3 rangées.`);
        return;
      }
      const existingIdx = stagedPlacement.findIndex(
        (e) => e.coord.row === coord.row && e.coord.col === coord.col,
      );
      if (existingIdx !== -1) {
        // Remove piece on click if already occupied
        setStagedPlacement(stagedPlacement.filter((_, i) => i !== existingIdx));
        playTacticalSfx('move');
        return;
      }

      if (placedCounts[selectedBrushCharacter] >= ARMY_COMPOSITION[selectedBrushCharacter]) {
        // Automatically switch brush to next character with remaining pieces
        const nextAvailable = CHARACTER_TYPES.find(
          (ch) => placedCounts[ch] < ARMY_COMPOSITION[ch],
        );
        if (!nextAvailable) {
          setStatusError(`Les 27 pièces sont déjà placées. Validez votre armée.`);
          return;
        }
        setSelectedBrushCharacter(nextAvailable);
        setStagedPlacement([...stagedPlacement, { character: nextAvailable, coord }]);
      } else {
        setStagedPlacement([...stagedPlacement, { character: selectedBrushCharacter, coord }]);
      }
      playTacticalSfx('move');
      return;
    }

    const clickedPiece = view.pieces.find(
      (p) => p.position.row === coord.row && p.position.col === coord.col,
    );

    // Always allow touch inspection of any piece on the board (even during opponent's turn)
    const clickedSameInspected =
      inspectedSquare !== null &&
      inspectedSquare.row === coord.row &&
      inspectedSquare.col === coord.col;
    const isTargetingAction =
      activeCardInUse !== null || traqueurMarkModePieceId !== null;

    if (clickedPiece) {
      if (
        clickedSameInspected &&
        !isTargetingAction &&
        (view.phase !== 'playing' || view.turn.activePlayer !== viewerColor)
      ) {
        setInspectedSquare(null);
      } else {
        setInspectedSquare(coord);
      }
    } else if (
      view.phase !== 'playing' ||
      view.turn.activePlayer !== viewerColor ||
      (!selectedSquare && !isTargetingAction)
    ) {
      setInspectedSquare(null);
    }

    if (view.phase !== 'playing' || view.turn.activePlayer !== viewerColor) {
      return;
    }

    // 2. Active Card Targeting
    if (activeCardInUse !== null) {
      if (
        activeCardInUse === 'kamikaze' ||
        activeCardInUse === 'invincibilite' ||
        activeCardInUse === 'protection' ||
        activeCardInUse === 'contre_espionnage'
      ) {
        if (!clickedPiece || clickedPiece.owner !== viewerColor) {
          setStatusError(`Sélectionnez l’une de vos propres pièces.`);
          return;
        }
        if (
          clickedPiece.character &&
          !isCardAllowedOnCharacter(activeCardInUse, clickedPiece.character)
        ) {
          setStatusError(
            `Impossible : ${CARD_CATALOG[activeCardInUse].name} ne peut pas être joué sur ${CHARACTER_CATALOG[clickedPiece.character].name} (interdit sur le Roi et le Colosse).`,
          );
          return;
        }
        dispatchCardPlay({ card: activeCardInUse, targetPieceId: clickedPiece.id });
        return;
      }

      if (activeCardInUse === 'sacrifice') {
        if (
          !clickedPiece ||
          clickedPiece.owner !== viewerColor ||
          clickedPiece.character !== 'soldat'
        ) {
          setStatusError(`Sélectionnez un Soldat allié vivant à sacrifier.`);
          return;
        }
        dispatchCardPlay({ card: 'sacrifice', targetSoldierPieceId: clickedPiece.id });
        return;
      }

      if (
        activeCardInUse === 'revelation_temporaire' ||
        activeCardInUse === 'revelation_permanente'
      ) {
        if (!clickedPiece || clickedPiece.owner === viewerColor) {
          setStatusError(`Sélectionnez une pièce ennemie.`);
          return;
        }
        dispatchCardPlay({ card: activeCardInUse, targetEnemyPieceId: clickedPiece.id });
        return;
      }

      if (activeCardInUse === 'espionnage') {
        if (!clickedPiece || clickedPiece.owner === viewerColor) {
          setStatusError(`Sélectionnez jusqu’à 2 pièces ennemies à espionner.`);
          return;
        }
        const nextIds = espionageSelectedIds.includes(clickedPiece.id)
          ? espionageSelectedIds.filter((id) => id !== clickedPiece.id)
          : [...espionageSelectedIds, clickedPiece.id];
        setEspionageSelectedIds(nextIds);
        if (nextIds.length === 2) {
          dispatchCardPlay({ card: 'espionnage', targetEnemyPieceIds: nextIds });
        }
        return;
      }

      if (activeCardInUse === 'teleportation' || activeCardInUse === 'retreat') {
        if (!cardSourcePieceId) {
          if (!clickedPiece || clickedPiece.owner !== viewerColor) {
            setStatusError(`Sélectionnez d’abord la pièce alliée à déplacer.`);
            return;
          }
          setCardSourcePieceId(clickedPiece.id);
          return;
        }
        if (clickedPiece && clickedPiece.owner === viewerColor) {
          setCardSourcePieceId(clickedPiece.id);
          return;
        }
        dispatchCardPlay({
          card: activeCardInUse,
          targetPieceId: cardSourcePieceId,
          destination: coord,
        });
        return;
      }

      if (activeCardInUse === 'piege' || activeCardInUse === 'recrutement') {
        dispatchCardPlay({ card: activeCardInUse, destination: coord });
        return;
      }

      if (activeCardInUse === 'resurrection') {
        if (!selectedGraveyardPieceId) {
          setStatusError(`Sélectionnez d’abord la pièce à ressusciter dans votre cimetière.`);
          return;
        }
        dispatchCardPlay({
          card: 'resurrection',
          graveyardPieceId: selectedGraveyardPieceId,
          destination: coord,
        });
        return;
      }
    }

    // 2.5. Direct Traqueur Target Selection on the Board (§5)
    // - If explicit targeting mode ("🎯 Cibler") is active, clicking any markable enemy on the board marks it (0 PA).
    // - If the clicked revealed enemy is not yet capturable (e.g. distance 3–4 before being marked, or a revealed Colossus),
    //   clicking it on the board immediately marks it (0 PA) and unlocks 4-square Pursuit so a second click captures it!
    // - If the clicked enemy IS already capturable at distance 1–2 (and "🎯 Cibler" mode is not active),
    //   normal capture proceeds below without hijacking the capture or overwriting an existing mark!
    if (
      selectedOwnPieceView &&
      selectedOwnPieceView.character === 'traqueur' &&
      clickedPiece &&
      traqueurMarkTargets.some((t) => t.id === clickedPiece.id)
    ) {
      const matchingCaptureCandidates = highlightedMoves.filter(
        (m) => m.to.row === coord.row && m.to.col === coord.col,
      );
      if (
        traqueurMarkModePieceId === selectedOwnPieceView.id ||
        matchingCaptureCandidates.length === 0
      ) {
        handleExecuteTraqueurMark(selectedOwnPieceView.id, clickedPiece.id, coord);
        return;
      }
    }

    if (traqueurMarkModePieceId !== null) {
      if (clickedPiece && clickedPiece.id === traqueurMarkModePieceId) {
        setTraqueurMarkModePieceId(null);
        return;
      }
      if (clickedPiece && traqueurMarkTargets.some((t) => t.id === clickedPiece.id)) {
        handleExecuteTraqueurMark(traqueurMarkModePieceId, clickedPiece.id, coord);
        return;
      }
      if (clickedPiece && clickedPiece.owner === viewerColor) {
        setTraqueurMarkModePieceId(null);
        setSelectedSquare(coord);
        playTacticalSfx('select');
        return;
      }
      setStatusError(
        `Sélectionnez sur l’échiquier une cible ennemie déjà révélée à 1–4 cases orthogonales sans obstacle (ou annulez le ciblage).`,
      );
      playTacticalSfx('alert');
      return;
    }

    // 3. Normal / Jump / Rage / Piercing / Crossbow Piece Movement & Attack
    if (selectedSquare) {
      const selectedPiece = view.pieces.find(
        (p) =>
          p.position.row === selectedSquare.row &&
          p.position.col === selectedSquare.col &&
          p.owner === viewerColor,
      );
      const matchingCandidates = highlightedMoves.filter(
        (m) => m.to.row === coord.row && m.to.col === coord.col,
      );

      if (selectedPiece && matchingCandidates.length > 1) {
        setPendingMoveDisambiguation({
          pieceId: selectedPiece.id,
          destination: coord,
          candidates: matchingCandidates,
          isCaptureTarget: Boolean(clickedPiece),
        });
        playTacticalSfx('select');
        return;
      }

      if (selectedPiece && matchingCandidates.length === 1) {
        dispatchPieceMove(
          selectedPiece.id,
          coord,
          matchingCandidates[0]!.kind,
          Boolean(clickedPiece),
        );
        return;
      }
    }

    setPendingMoveDisambiguation(null);
    setTraqueurMarkModePieceId(null);
    const clickedSameSelected =
      selectedSquare !== null &&
      selectedSquare.row === coord.row &&
      selectedSquare.col === coord.col;
    if (clickedPiece && clickedPiece.owner === viewerColor) {
      if (clickedSameSelected) {
        setSelectedSquare(null);
        setInspectedSquare(null);
      } else {
        setSelectedSquare(coord);
        playTacticalSfx('select');
      }
    } else {
      setSelectedSquare(null);
      if (!clickedPiece) {
        setInspectedSquare(null);
      } else if (clickedSameInspected) {
        setInspectedSquare(null);
      }
    }
  };

  // Keyboard shortcuts (§8): Escape (cancel selection/modal), ArrowLeft/ArrowRight (navigate move history), Space (contextual action)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (privacyCurtainFor !== null) {
        return;
      }
      const target = ev.target as HTMLElement | null;
      const tagName = target?.tagName?.toUpperCase() ?? '';
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (ev.key === 'Escape') {
        if (confirmingCard) {
          setConfirmingCard(null);
          return;
        }
        if (confirmingResign) {
          setConfirmingResign(false);
          return;
        }
        if (pendingImportantConfirm) {
          setPendingImportantConfirm(null);
          return;
        }
        if (showCardHistoryModal) {
          setShowCardHistoryModal(false);
          return;
        }
        if (showInGameRulesModal) {
          setShowInGameRulesModal(false);
          return;
        }
        if (activeCardInUse) {
          setActiveCardInUse(null);
          setCardSourcePieceId(null);
          setEspionageSelectedIds([]);
          return;
        }
        if (pendingMoveDisambiguation) {
          setPendingMoveDisambiguation(null);
          return;
        }
        if (traqueurMarkModePieceId) {
          setTraqueurMarkModePieceId(null);
          return;
        }
        if (annotationModeActive || annotationsOpen) {
          setAnnotationModeActive(false);
          setAnnotationsOpen(false);
          setPendingArrowStart(null);
          return;
        }
        if (inspectedLogSeq !== null) {
          setInspectedLogSeq(null);
          return;
        }
        if (selectedSquare || inspectedSquare) {
          setSelectedSquare(null);
          setInspectedSquare(null);
        }
        return;
      }

      if (ev.key === 'ArrowLeft' && view.actionLog.length > 0) {
        ev.preventDefault();
        setInspectedLogSeq((curr) => {
          if (curr === null) {
            return view.actionLog[view.actionLog.length - 1]!.seq;
          }
          const idx = view.actionLog.findIndex((e) => e.seq === curr);
          if (idx > 0) return view.actionLog[idx - 1]!.seq;
          return curr;
        });
        return;
      }

      if (ev.key === 'ArrowRight' && view.actionLog.length > 0) {
        ev.preventDefault();
        setInspectedLogSeq((curr) => {
          if (curr === null) return null;
          const idx = view.actionLog.findIndex((e) => e.seq === curr);
          if (idx !== -1 && idx < view.actionLog.length - 1) {
            return view.actionLog[idx + 1]!.seq;
          }
          return null;
        });
        return;
      }

      if (ev.key === ' ' && tagName !== 'BUTTON') {
        if (view.phase === 'playing' && view.turn.activePlayer === viewerColor) {
          if (view.turn.pendingCavalierJumpPieceId) {
            ev.preventDefault();
            if (mode === 'online' && onOnlineAction) {
              onOnlineAction.stopJump();
            } else {
              const prevPlayer = localState.turn.activePlayer;
              const next = stopCavalierJumpChain(localState, viewerColor, Date.now());
              setLocalState(next);
              setSelectedSquare(null);
              if (mode === 'local' && next.phase === 'playing' && next.turn.activePlayer !== prevPlayer) {
                setPrivacyCurtainFor(next.turn.activePlayer);
              }
            }
          } else if (view.turn.pendingBerserkerRagePieceId) {
            ev.preventDefault();
            if (mode === 'online' && onOnlineAction) {
              onOnlineAction.skipRage();
            } else {
              const prevPlayer = localState.turn.activePlayer;
              const next = skipBerserkerRageMove(localState, viewerColor, Date.now());
              setLocalState(next);
              setSelectedSquare(null);
              if (mode === 'local' && next.phase === 'playing' && next.turn.activePlayer !== prevPlayer) {
                setPrivacyCurtainFor(next.turn.activePlayer);
              }
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    privacyCurtainFor,
    localState,
    confirmingCard,
    confirmingResign,
    pendingImportantConfirm,
    showCardHistoryModal,
    showInGameRulesModal,
    activeCardInUse,
    pendingMoveDisambiguation,
    traqueurMarkModePieceId,
    annotationModeActive,
    annotationsOpen,
    inspectedLogSeq,
    selectedSquare,
    inspectedSquare,
    view.actionLog,
    view.phase,
    view.turn.activePlayer,
    view.turn.pendingCavalierJumpPieceId,
    view.turn.pendingBerserkerRagePieceId,
    viewerColor,
    mode,
    onOnlineAction,
  ]);

  const rightHelpMatches = useMemo(() => {
    const pieces = filterTutorialsByQuery(
      CHARACTER_TYPES.map((c) => PIECE_TUTORIALS[c]),
      rightHelpQuery,
      (p) => `${p.role} ${p.movements} ${p.specialAbilities}`,
    );
    const rules = filterTutorialsByQuery(
      SPECIAL_RULE_TUTORIALS,
      rightHelpQuery,
      (r) => `${r.summary} ${r.whenToUse}`,
    );
    return { pieces, rules };
  }, [rightHelpQuery]);

  const ownGraveyard = view.graveyard.filter((g) => g.owner === viewerColor);
  const enemyGraveyard = view.graveyard.filter((g) => g.owner !== viewerColor);
  const lastMoveSummary = view.lastMove ? formatLastMoveSummary(view.lastMove) : null;
  const inspectedPiece = inspectedSquare
    ? view.pieces.find(
        (p) =>
          p.position.row === inspectedSquare.row && p.position.col === inspectedSquare.col,
      ) ?? null
    : null;

  const pairedTurnHistory = useMemo(
    () => buildPairedTurnHistory(view.actionLog, view.pieces),
    [view.actionLog, view.pieces],
  );
  const latestActionSeq =
    view.actionLog.length > 0 ? view.actionLog[view.actionLog.length - 1]!.seq : null;
  const inspectedLogEntry = useMemo(
    () =>
      inspectedLogSeq !== null
        ? (view.actionLog.find((e) => e.seq === inspectedLogSeq) ?? null)
        : null,
    [view.actionLog, inspectedLogSeq],
  );
  const inspectedLogMeta = useMemo(
    () => (inspectedLogEntry ? extractCompactMoveMeta(inspectedLogEntry, view.pieces) : null),
    [inspectedLogEntry, view.pieces],
  );

  const activeVisualStyle: VisualStyleMode = settings.visualStyle ?? 'classic';

  // Local Privacy Transition Screen (§12.1) — MUST stay after every React hook so hook count never changes!
  if (mode === 'local' && privacyCurtainFor !== null) {
    return (
      <div
        className={`bw-privacy-curtain bw-style-${activeVisualStyle}`}
        data-visual-style={activeVisualStyle}
      >
        <div className="bw-privacy-card">
          <div className="bw-privacy-badge">CONFIDENTIALITÉ MODE LOCAL (§12.1)</div>
          <h2>
            Tour du Joueur{' '}
            <span className={privacyCurtainFor === 'red' ? 'bw-text-red' : 'bw-text-silver'}>
              {privacyCurtainFor === 'red' ? 'ROUGE' : 'NOIR'}
            </span>
          </h2>
          <p>
            Les identités de vos pièces et vos informations de reconnaissance privées sont masquées
            pendant le changement de joueur. Assurez-vous que seul le joueur{' '}
            <strong>{privacyCurtainFor === 'red' ? 'Rouge' : 'Noir'}</strong> regarde l’écran.
          </p>
          <button
            type="button"
            className="bw-btn bw-btn-primary bw-btn-lg"
            onClick={() => setPrivacyCurtainFor(null)}
          >
            Je suis le Joueur {privacyCurtainFor === 'red' ? 'Rouge' : 'Noir'} — Révéler le Plateau
          </button>
        </div>
      </div>
    );
  }

  const isViewerTurn =
    mode === 'spectator'
      ? false
      : view.phase === 'placement'
        ? !ownPlacementConfirmed
        : view.phase === 'playing'
          ? view.turn.activePlayer === viewerColor
          : false;

  const opponentStatusLabel =
    mode === 'training_ai'
      ? `🤖 L’IA (${AI_DIFFICULTY_CATALOG[aiDifficulty].label}) réfléchit…`
      : mode === 'tutorial'
        ? '🎓 Tour de l’Instructeur…'
        : '⏳ Tour adverse — L’adversaire réfléchit ou joue…';

  const handleExportMatchAnalysis = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      matchId: view.matchId,
      mode,
      phase: view.phase,
      turnsPlayed: view.turn.turnNumber,
      winner: view.winner,
      outcomeReason: view.outcomeReason,
      turns: pairedTurnHistory,
      actionLog: view.actionLog,
    };
    const jsonText = JSON.stringify(payload, null, 2);
    try {
      if (typeof window !== 'undefined' && typeof Blob !== 'undefined') {
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `blind-war-analyse-${view.matchId}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
      setTacticalToast({
        id: `export-${Date.now()}`,
        kind: 'action',
        text: '📥 Analyse de la partie exportée en JSON !',
      });
      playTacticalSfx('menu');
    } catch {
      setTacticalToast({
        id: `export-err-${Date.now()}`,
        kind: 'action',
        text: '📋 Historique prêt pour analyse.',
      });
    }
  };

  const handleOpenCardConfirm = (cardId: CardType) => {
    setTraqueurMarkModePieceId(null);
    setPendingMoveDisambiguation(null);
    if (activeCardInUse === cardId) {
      setActiveCardInUse(null);
      setCardSourcePieceId(null);
      setEspionageSelectedIds([]);
      return;
    }
    // Global immediate cards (Block, Brouillard, Double Action) open confirmation if confirmImportantActions is enabled
    if (cardId === 'block' || cardId === 'brouillard' || cardId === 'double_action') {
      if (settings.confirmImportantActions) {
        setConfirmingCard(cardId);
      } else {
        dispatchCardPlay({ card: cardId });
      }
      return;
    }
    // Targeted cards switch directly into on-board target selection without an extra modal click (§5)
    setConfirmingCard(null);
    setActiveCardInUse(cardId);
    setCardSourcePieceId(null);
    setEspionageSelectedIds([]);
    playTacticalSfx('select');
    if (cardId === 'resurrection') {
      setRightPanelTab('match');
      setTabletSideTab('match');
    }
  };

  const resolvedPlayersMeta: MatchPlayersMeta = playersMeta ?? {
    red: {
      displayName:
        mode === 'tutorial'
          ? 'Apprenti (Rouge)'
          : mode === 'spectator'
            ? 'Commandant Rouge (IA)'
            : 'Joueur Rouge',
      eloRating: mode === 'online' ? 200 : null,
      avatarBadge: '♔',
      avatarImage: null,
    },
    black: {
      displayName:
        mode === 'tutorial'
          ? 'Instructeur'
          : mode === 'training_ai'
            ? `IA ${AI_DIFFICULTY_CATALOG[aiDifficulty].label}`
            : mode === 'spectator'
              ? 'Commandant Noir (IA)'
              : mode === 'local'
                ? 'Joueur Noir (Local)'
                : 'Adversaire Noir',
      eloRating: mode === 'online' ? 200 : null,
      avatarBadge: '♚',
      avatarImage: null,
    },
  };

  return (
    <div
      className={`bw-game-layout bw-style-${activeVisualStyle}`}
      data-visual-style={activeVisualStyle}
    >
      {/* Top Strategic HUD Bar : Joueurs, Avatars, Elo, Horloges, État du tour & Commandes */}
      <header className="bw-game-topbar">
        <div className="bw-topbar-left">
          <button
            type="button"
            className="bw-btn bw-btn-ghost bw-btn-sm"
            onClick={() => {
              if (settings.confirmImportantActions && view.phase === 'playing' && mode !== 'tutorial') {
                setPendingImportantConfirm('exit');
              } else {
                onExitToMenu();
              }
            }}
          >
            ← Quitter
          </button>
          <span className="bw-mode-pill">
            {mode === 'tutorial'
              ? 'TUTORIEL'
              : mode === 'training_ai'
                ? `ENTRAÎNEMENT IA (${AI_DIFFICULTY_CATALOG[aiDifficulty].badge})`
                : mode === 'spectator'
                  ? 'MODE SPECTATEUR'
                  : mode === 'local'
                    ? 'LOCAL 2J'
                    : view.mode === 'matchmaking_ranked'
                      ? 'CLASSÉ ELO'
                      : 'EN LIGNE'}
          </span>
        </div>

        {/* Joueurs avec Avatar, Pseudo, ELO, Horloge + État du tour au centre */}
        <div className="bw-clocks-bar" role="region" aria-label="Joueurs, classement Elo, tour et horloges">
          <div
            className={`bw-player-banner bw-player-banner-red${view.turn.activePlayer === 'red' && view.phase === 'playing' ? ' bw-clock-active' : ''}`}
          >
            <PieceAvatar
              badge={resolvedPlayersMeta.red.avatarBadge}
              avatarImage={resolvedPlayersMeta.red.avatarImage}
              alt={resolvedPlayersMeta.red.displayName}
              owner="red"
              size="sm"
            />
            <div className="bw-player-banner-meta">
              <div className="bw-player-banner-name-row">
                <strong className="bw-player-banner-name">{resolvedPlayersMeta.red.displayName}</strong>
                {resolvedPlayersMeta.red.eloRating !== null && (
                  <span className="bw-elo-mini">{resolvedPlayersMeta.red.eloRating} ELO</span>
                )}
              </div>
              <span className="bw-player-banner-sub">Camp Rouge • Tps : <b className="bw-clock-time-inline">{formatClockMs(view.clock.remainingMs.red)}</b></span>
            </div>
          </div>

          <div className="bw-turn-center-badge">
            {view.phase === 'placement' ? (
              <div className="bw-turn-center-stack">
                <span>
                  PRÉP. <strong>{mode === 'online' ? `${onlinePrepRemainingSec ?? 90}s` : `${localPrepSecondsLeft}s`}</strong>
                </span>
                <small>
                  🔴 {view.placementStatus.redConfirmed ? 'Prêt' : '…'} • ⚫{' '}
                  {view.placementStatus.blackConfirmed ? 'Prêt' : '…'}
                </small>
              </div>
            ) : view.phase === 'finished' ? (
              <div className="bw-turn-center-stack">
                <strong>
                  🏁 Fin : {view.winner === 'draw' ? 'Match nul' : view.winner === 'red' ? 'Victoire Rouge' : 'Victoire Noir'}
                </strong>
                <small>Tour #{view.turn.turnNumber}</small>
              </div>
            ) : (
              <div className="bw-turn-center-stack">
                <span className={`bw-turn-clarity-pill ${view.turn.activePlayer === viewerColor ? 'yours' : ''}`}>
                  {view.turn.activePlayer === viewerColor
                    ? `🟢 À vous (${view.turn.remainingActions} PA)`
                    : '⏳ Tour adverse'}
                </span>
                <small>
                  Tour #{view.turn.turnNumber}
                  {view.repetitionWarningActive ? ` • ⚠️ Rép. ${view.maxRepetitionCountSeen}/5` : ''}
                </small>
              </div>
            )}
          </div>

          <div
            className={`bw-player-banner bw-player-banner-black${view.turn.activePlayer === 'black' && view.phase === 'playing' ? ' bw-clock-active' : ''}`}
          >
            <PieceAvatar
              badge={resolvedPlayersMeta.black.avatarBadge}
              avatarImage={resolvedPlayersMeta.black.avatarImage}
              alt={resolvedPlayersMeta.black.displayName}
              owner="black"
              size="sm"
            />
            <div className="bw-player-banner-meta">
              <div className="bw-player-banner-name-row">
                <strong className="bw-player-banner-name">{resolvedPlayersMeta.black.displayName}</strong>
                {resolvedPlayersMeta.black.eloRating !== null && (
                  <span className="bw-elo-mini">{resolvedPlayersMeta.black.eloRating} ELO</span>
                )}
              </div>
              <span className="bw-player-banner-sub">Camp Noir • Tps : <b className="bw-clock-time-inline">{formatClockMs(view.clock.remainingMs.black)}</b></span>
            </div>
          </div>
        </div>

        <div className="bw-topbar-right">
          {onChangeVisualStyle && (
            <div
              className="bw-visual-style-segmented bw-visual-style-toggle bw-ingame-style-segmented"
              role="group"
              aria-label="Choisir entre le Style classique et le Style Pixel Art en partie"
              data-visual-style={activeVisualStyle}
            >
              <button
                type="button"
                className={`bw-visual-style-seg-btn ${activeVisualStyle === 'classic' ? 'active' : ''}`}
                data-style-segment="classic"
                aria-pressed={activeVisualStyle === 'classic'}
                onClick={() => {
                  if (activeVisualStyle !== 'classic') onChangeVisualStyle('classic');
                }}
                title="Activer le Style classique sans interrompre la partie"
              >
                🏛️ Classique
              </button>
              <button
                type="button"
                className={`bw-visual-style-seg-btn ${activeVisualStyle === 'pixel_art' ? 'active' : ''}`}
                data-style-segment="pixel_art"
                aria-pressed={activeVisualStyle === 'pixel_art'}
                onClick={() => {
                  if (activeVisualStyle !== 'pixel_art') onChangeVisualStyle('pixel_art');
                }}
                title="Activer le Style Pixel Art sans interrompre la partie"
              >
                👾 Pixel Art
              </button>
            </div>
          )}
          {onChangeTheme && (
            <label
              className="bw-nav-theme-picker bw-ingame-theme-picker"
              title={`Changer le thème (${activeVisualStyle === 'pixel_art' ? 'Style Pixel Art' : 'Style classique'}) en direct`}
            >
              <span className="bw-nav-theme-icon" aria-hidden="true">
                {activeVisualStyle === 'pixel_art' ? '👾' : '🎨'}
              </span>
              <select
                className="bw-nav-theme-select bw-ingame-theme-select"
                aria-label="Choisir le thème en partie"
                value={settings.siteThemeId}
                onChange={(e) => onChangeTheme(e.target.value as ThemeId)}
              >
                {getThemesForVisualStyle(activeVisualStyle).map((t) => (
                  <option key={t.themeId} value={t.themeId}>
                    {t.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {view.cardNotifications.length > 0 && (
            <button
              type="button"
              className="bw-btn bw-btn-secondary bw-btn-sm"
              onClick={() => setShowCardHistoryModal(true)}
              title="Consulter les dernières cartes jouées"
            >
              🔔 {view.cardNotifications.length}
            </button>
          )}
          <button
            type="button"
            className="bw-btn bw-btn-secondary bw-btn-sm"
            onClick={() => setShowInGameRulesModal(true)}
          >
            📖 Aide & Règles
          </button>
          {(mode === 'local' || mode === 'training_ai') && (
            <button
              type="button"
              className="bw-btn bw-btn-secondary bw-btn-sm"
              title="Recommencer une nouvelle partie immédiatement"
              onClick={() => {
                if (settings.confirmImportantActions && view.phase === 'playing') {
                  setPendingImportantConfirm('restart');
                } else {
                  handleRestartLocalMatch();
                }
              }}
            >
              🔄 Recommencer
            </button>
          )}
          {view.phase === 'playing' && mode !== 'tutorial' && (
            <>
              <button
                type="button"
                className="bw-btn bw-btn-secondary bw-btn-sm"
                onClick={() => {
                  if (settings.confirmImportantActions) {
                    setPendingImportantConfirm('draw');
                    return;
                  }
                  if (mode === 'online' && onOnlineAction) {
                    onOnlineAction.offerDraw();
                  } else {
                    setLocalState(proposeOrAcceptMutualDraw(localState, viewerColor, Date.now()));
                  }
                }}
              >
                {view.drawOfferFrom && view.drawOfferFrom !== viewerColor
                  ? '🤝 Accepter Nul'
                  : '🤝 Nul'}
              </button>
              <button
                type="button"
                className="bw-btn bw-btn-danger bw-btn-sm"
                onClick={() => {
                  if (settings.confirmImportantActions) {
                    setConfirmingResign(true);
                  } else if (mode === 'online' && onOnlineAction) {
                    onOnlineAction.resign();
                  } else {
                    setLocalState(resignMatch(localState, viewerColor, Date.now()));
                  }
                }}
              >
                🏳️ Abandon
              </button>
            </>
          )}
        </div>
      </header>

      {/* High-Visibility Animated Opponent Card Notification Spotlight (§2.2 - §2.5) */}
      {activeOpponentCardAlert && (
        <div
          className={`bw-card-spotlight ${CARD_CATEGORY_META[activeOpponentCardAlert.category].className}`}
          role="alert"
          aria-live="assertive"
        >
          <div className="bw-card-spotlight-inner">
            <div className="bw-card-spotlight-illustration">
              <span className="bw-card-spotlight-icon">
                <CardArtwork card={activeOpponentCardAlert.card} size="lg" framed />
              </span>
              <span className="bw-card-spotlight-cat">
                {CARD_CATEGORY_META[activeOpponentCardAlert.category].label}
              </span>
            </div>

            <div className="bw-card-spotlight-content">
              <div className="bw-card-spotlight-kicker">
                <span>
                  ⚡ CARTE UTILISÉE PAR LE JOUEUR{' '}
                  <strong>{activeOpponentCardAlert.actor === 'red' ? 'ROUGE 🔴' : 'NOIR ⚫'}</strong>
                </span>
                <span className="bw-card-spotlight-turn">
                  Tour #{activeOpponentCardAlert.turnNumber}
                </span>
              </div>

              <h3 className="bw-card-spotlight-title">
                {activeOpponentCardAlert.cardName.toUpperCase()}
              </h3>

              <p className="bw-card-spotlight-desc">
                {activeOpponentCardAlert.shortDescription}
              </p>

              <div className="bw-card-spotlight-consequence">
                <strong>Conséquence visible :</strong> {activeOpponentCardAlert.consequenceText}
              </div>
            </div>

            <div className="bw-card-spotlight-actions">
              <button
                type="button"
                className="bw-btn bw-btn-primary bw-btn-sm"
                onClick={() => setActiveOpponentCardAlert(null)}
              >
                ✕ Compris
              </button>
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => {
                  setActiveOpponentCardAlert(null);
                  setShowCardHistoryModal(true);
                }}
              >
                📜 Historique
              </button>
            </div>
          </div>
          <div className="bw-card-spotlight-progress" />
        </div>
      )}

      {/* High-Visibility Animated Own New Card Draw Indicator (§1 Indicateur nouvelle carte) */}
      {activeNewCardAlert && (
        <div
          className={`bw-new-card-banner ${CARD_CATEGORY_META[activeNewCardAlert.category].className}`}
          role="status"
          aria-live="polite"
        >
          <div className="bw-new-card-banner-inner">
            <div className="bw-new-card-illustration">
              <span className="bw-new-card-sparkle" aria-hidden="true">✨</span>
              <span className="bw-new-card-artwork">
                <CardArtwork card={activeNewCardAlert.card} size="lg" framed />
              </span>
              <span className="bw-new-card-cat">
                {CARD_CATEGORY_META[activeNewCardAlert.category].label}
              </span>
            </div>

            <div className="bw-new-card-body">
              <div className="bw-new-card-kicker-row">
                <span className="bw-new-card-kicker">🎁 Nouvelle carte obtenue !</span>
                <span className="bw-new-card-source-pill">
                  {activeNewCardAlert.source === 'sacrifice'
                    ? 'Via Sacrifice'
                    : 'Bonus 3 éliminations'}
                </span>
                <span className="bw-new-card-hand-pill">
                  Main : {view.ownHand.length}/{activeNewCardAlert.maxHandSize}
                </span>
              </div>
              <h3 className="bw-new-card-title">{activeNewCardAlert.cardName}</h3>
              <p className="bw-new-card-desc">{activeNewCardAlert.shortDescription}</p>
            </div>

            <div className="bw-new-card-actions">
              <button
                type="button"
                className="bw-btn bw-btn-primary bw-btn-sm"
                onClick={() => setActiveNewCardAlert(null)}
              >
                ✓ Super !
              </button>
            </div>
          </div>
          <div className="bw-new-card-progress" />
        </div>
      )}

      {/* Compact Validation Wait Banner ONLY when own placement is locked (progress pills sit in topbar) */}
      {view.phase === 'placement' && ownPlacementConfirmed && (
        <div className="bw-placement-sync-section">
          <div className="bw-placement-validated-banner" role="status" aria-live="polite">
            <div className="bw-placement-check-orb" aria-hidden="true">
              ✅
            </div>
            <div className="bw-placement-validated-text">
              <h3>Placement validé (27/27)</h3>
              <p>Votre armée est verrouillée. En attente de l’autre joueur…</p>
            </div>
            <div className="bw-placement-wait-spinner" aria-label="En attente de l'adversaire">
              <span className="bw-spinner-ring" />
              <span>Synchronisation…</span>
            </div>
          </div>
        </div>
      )}

      {/* Animated Match-Start Transition Banner when both placements are confirmed */}
      {showMatchStartBanner && view.phase === 'playing' && (
        <div className="bw-match-start-banner" role="status" aria-live="polite">
          <span className="bw-match-start-icon">
            <PieceArtwork character="soldat" owner={viewerColor} size="xs" />
          </span>
          <div>
            <strong>Début de la partie !</strong>
            <span> Les deux placements sont validés. Place au combat !</span>
          </div>
          <button
            type="button"
            className="bw-btn bw-btn-ghost bw-btn-sm"
            onClick={() => setShowMatchStartBanner(false)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Tutorial Coaching Banner (§12.5) */}
      {mode === 'tutorial' && tutorialScenario && (
        <div className="bw-tutorial-banner bw-tutorial-banner-compact">
          <div className="bw-tutorial-banner-info">
            <div className="bw-tutorial-banner-head">
              <span className="bw-tutorial-theme-badge">
                Thème {tutorialScenario.themeNumber}/10 — {tutorialScenario.themeTitle}
              </span>
              <h3>{tutorialScenario.subtitle}</h3>
            </div>
            <p className="bw-tutorial-obj">{tutorialScenario.objectiveDescription}</p>
            {showTutorialHints && tutorialScenario.coachingTips.length > 0 && (
              <ul className="bw-tutorial-tips">
                {tutorialScenario.coachingTips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="bw-tutorial-actions">
            {tutorialScenario.coachingTips.length > 0 && (
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => setShowTutorialHints((curr) => !curr)}
              >
                {showTutorialHints ? 'Masquer indices' : '💡 Indices'}
              </button>
            )}
            {tutorialCompleted ? (
              <div className="bw-tutorial-success">
                <span>✅ Objectif accompli !</span>
                {onNextTutorialStep && (
                  <button
                    type="button"
                    className="bw-btn bw-btn-primary bw-btn-sm"
                    onClick={onNextTutorialStep}
                  >
                    Leçon Suivante →
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="bw-btn bw-btn-secondary bw-btn-sm"
                onClick={() => setLocalState(tutorialScenario.createInitialState())}
              >
                ↺ Réinitialiser
              </button>
            )}
            {onSkipTutorial && (
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={onSkipTutorial}
                title="Passer le tutoriel et accéder directement aux parties"
              >
                ⏭ Passer le tutoriel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Training Situation or Spectator Control Strip (§10.A, §10.C) */}
      {mode === 'training_ai' && trainingSituationTitle && (
        <div className="bw-training-drill-banner" role="region" aria-label="Situation d'entraînement">
          <span>
            🎯 <strong>Situation tactique :</strong> {trainingSituationTitle} — Adversaire IA :{' '}
            <strong>{AI_DIFFICULTY_CATALOG[aiDifficulty].label}</strong>
          </span>
          {initialLocalState && (
            <button
              type="button"
              className="bw-btn bw-btn-secondary bw-btn-xs"
              onClick={() => {
                setLocalState(initialLocalState);
                setSelectedSquare(null);
                setInspectedLogSeq(null);
              }}
            >
              ↺ Rejouer cette situation
            </button>
          )}
        </div>
      )}

      {mode === 'spectator' && (
        <div className="bw-spectator-banner" role="region" aria-label="Contrôles du mode spectateur">
          <div>
            👁️ <strong>Mode Spectateur :</strong> Vous observez la partie sans intervenir. Seules les
            identités révélées publiquement selon les règles sont affichées.
          </div>
          {!onlineView && (
            <div className="bw-spectator-controls">
              <button
                type="button"
                className="bw-btn bw-btn-primary bw-btn-xs"
                onClick={() => setSpectatorAutoPlay((v) => !v)}
              >
                {spectatorAutoPlay ? '⏸ Pause' : '▶ Lecture auto'}
              </button>
              <button
                type="button"
                className="bw-btn bw-btn-secondary bw-btn-xs"
                disabled={localState.phase !== 'playing'}
                onClick={() =>
                  setLocalState((prev) =>
                    prev.phase === 'playing'
                      ? executeAiTurnStep(prev, aiDifficulty, Date.now())
                      : prev,
                  )
                }
              >
                ⏭ Coup suivant
              </button>
            </div>
          )}
        </div>
      )}

      {/* Discrete Tactical Notification Toast (§8 Notifications discrètes) */}
      {tacticalToast && (
        <div
          className={`bw-tactical-toast bw-tactical-toast-${tacticalToast.kind}`}
          role="status"
          aria-live="polite"
        >
          <span>{tacticalToast.text}</span>
          <button
            type="button"
            className="bw-toast-close"
            onClick={() => setTacticalToast(null)}
            aria-label="Fermer la notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* Special Sub-Turn Action Prompts (Bonus Turn, Cavalier Jump Chain, Berserker Rage, Soldier Promotion) */}
      {view.phase === 'playing' &&
        view.turn.activePlayer === viewerColor &&
        (view.turn.isBonusTurn ||
          view.turn.doubleActionActive ||
          Boolean(view.turn.pendingCavalierJumpPieceId) ||
          Boolean(view.turn.pendingBerserkerRagePieceId) ||
          Boolean(view.turn.pendingPromotionPieceId)) && (
        <div className="bw-subturn-alerts">
          {view.turn.isBonusTurn && (
            <div className="bw-alert-banner bw-alert-gold">
              ⚡{' '}
              <strong>
                Tour Bonus actif (
                {view.turn.bonusTurnReason ?? '2+ éliminations dans le même tour'}) :
              </strong>{' '}
              vous disposez d’1 déplacement supplémentaire (aucune carte autorisée).
            </div>
          )}
          {view.turn.doubleActionActive && (
            <div className="bw-alert-banner bw-alert-red">
              ⏩ <strong>Double Action active :</strong> {view.turn.remainingActions} action(s) restante(s) (aucune 2e carte autorisée).
            </div>
          )}
          {view.turn.pendingCavalierJumpPieceId && (
            <div className="bw-alert-banner bw-alert-gold">
              <span className="bw-btn-icon-label">
                <PieceArtwork character="cavalier" owner={viewerColor} size="xs" />{' '}
                <span>
                  <strong>Enchaînement de saut du Cavalier possible !</strong> Cliquez sur une case
                  de saut dorée pour continuer, ou arrêtez votre enchaînement :
                </span>
              </span>
              <button
                type="button"
                className="bw-btn bw-btn-primary"
                onClick={() => {
                  if (mode === 'online' && onOnlineAction) {
                    onOnlineAction.stopJump();
                  } else {
                    const prev = localState.turn.activePlayer;
                    const next = stopCavalierJumpChain(localState, viewerColor, Date.now());
                    setLocalState(next);
                    setSelectedSquare(null);
                    if (mode === 'local' && next.turn.activePlayer !== prev) {
                      setPrivacyCurtainFor(next.turn.activePlayer);
                    }
                  }
                }}
              >
                Terminer l’enchaînement de sauts
              </button>
            </div>
          )}
          {view.turn.pendingBerserkerRagePieceId && (
            <div className="bw-alert-banner bw-alert-red">
              <span className="bw-btn-icon-label">
                <PieceArtwork character="berserker" owner={viewerColor} size="xs" />{' '}
                <span>
                  <strong>Rage du Berserker déclenchée !</strong> Effectuez un 2e déplacement gratuit
                  (sans élimination) ou passez :
                </span>
              </span>
              <button
                type="button"
                className="bw-btn bw-btn-secondary"
                onClick={() => {
                  if (mode === 'online' && onOnlineAction) {
                    onOnlineAction.skipRage();
                  } else {
                    const prev = localState.turn.activePlayer;
                    const next = skipBerserkerRageMove(localState, viewerColor, Date.now());
                    setLocalState(next);
                    setSelectedSquare(null);
                    if (mode === 'local' && next.turn.activePlayer !== prev) {
                      setPrivacyCurtainFor(next.turn.activePlayer);
                    }
                  }
                }}
              >
                Ignorer le déplacement de Rage
              </button>
            </div>
          )}
          {view.turn.pendingPromotionPieceId && (
            <div className="bw-promotion-modal">
              <h4>🎖️ Promotion du Soldat (§6.9) — Choisissez votre nouveau personnage :</h4>
              <div className="bw-promotion-choices">
                {view.turn.availablePromotionChoices.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    className="bw-btn bw-btn-primary bw-btn-icon-label"
                    onClick={() => {
                      if (mode === 'online' && onOnlineAction) {
                        onOnlineAction.promoteSoldier(ch);
                      } else {
                        const prev = localState.turn.activePlayer;
                        const next = selectSoldierPromotion(localState, viewerColor, ch, Date.now());
                        setLocalState(next);
                        setSelectedSquare(null);
                        if (mode === 'local' && next.turn.activePlayer !== prev) {
                          setPrivacyCurtainFor(next.turn.activePlayer);
                        }
                      }
                    }}
                  >
                    <PieceArtwork character={ch} owner={viewerColor} size="xs" />{' '}
                    <span>{CHARACTER_DOSSIERS[ch].name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Card Targeting Helper Banner */}
      {activeCardInUse && (
        <div className="bw-active-card-targeting-bar" role="status">
          <div>
            <strong>
              Ciblage actif : {CARD_DOSSIERS[activeCardInUse].badge}{' '}
              {CARD_DOSSIERS[activeCardInUse].name}
            </strong>{' '}
            —{' '}
            <span>
              {activeCardInUse === 'resurrection' && !selectedGraveyardPieceId
                ? 'Choisissez d’abord une pièce alliée dans votre Cimetière, puis cliquez sur votre ligne de départ.'
                : (activeCardInUse === 'teleportation' || activeCardInUse === 'retreat') &&
                    !cardSourcePieceId
                  ? 'Cliquez d’abord sur la pièce alliée à déplacer.'
                  : 'Cliquez sur une case ou pièce en surbrillance sur le plateau.'}
            </span>
          </div>
          <div className="bw-active-card-targeting-actions">
            {activeCardInUse === 'espionnage' && espionageSelectedIds.length === 1 && (
              <button
                type="button"
                className="bw-btn bw-btn-primary bw-btn-sm"
                onClick={() =>
                  dispatchCardPlay({
                    card: 'espionnage',
                    targetEnemyPieceIds: espionageSelectedIds,
                  })
                }
              >
                ✅ Confirmer sur 1 pièce
              </button>
            )}
            <button
              type="button"
              className="bw-btn bw-btn-ghost bw-btn-sm"
              onClick={() => {
                setActiveCardInUse(null);
                setCardSourcePieceId(null);
                setEspionageSelectedIds([]);
              }}
            >
              ✕ Annuler la carte
            </button>
          </div>
        </div>
      )}

      {statusError && (
        <div className="bw-error-toast" role="alert">
          ⚠️ {statusError}
        </div>
      )}

      {/* Main 3-Column Tactical Arena (§4 : À gauche Historique des coups, Au centre Échiquier, À droite Infos & Actions) */}
      <div className={`bw-arena-columns ${leftHistoryOpen ? '' : 'bw-arena-left-collapsed'}`}>
        {/* Left Sidebar: Collapsible Move History Panel (§4) + Dynamic Piece Dossier + Placement / Hand */}
        <aside className="bw-sidebar bw-sidebar-left">
          {/* Panneau Historique des Coups à gauche de l'échiquier (§4) */}
          <div
            className={`bw-panel bw-left-move-history-panel ${leftHistoryOpen ? 'open' : 'collapsed'}`}
            role="region"
            aria-label="Historique des coups à gauche"
          >
            <div className="bw-left-history-header">
              <div className="bw-left-history-title-wrap">
                <h3 className="bw-left-history-title">
                  📜 Coups ({view.actionLog.length})
                </h3>
                <span className="bw-left-history-turn-pill">T#{view.turn.turnNumber}</span>
              </div>
              <div className="bw-left-history-controls">
                {view.actionLog.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="bw-btn bw-btn-ghost bw-btn-xs"
                      title="Coup précédent (Flèche Gauche ←)"
                      onClick={() => {
                        setInspectedLogSeq((curr) => {
                          if (curr === null) return view.actionLog[view.actionLog.length - 1]!.seq;
                          const idx = view.actionLog.findIndex((e) => e.seq === curr);
                          return idx > 0 ? view.actionLog[idx - 1]!.seq : curr;
                        });
                      }}
                    >
                      ◀
                    </button>
                    <button
                      type="button"
                      className="bw-btn bw-btn-ghost bw-btn-xs"
                      title="Coup suivant / Direct (Flèche Droite →)"
                      disabled={inspectedLogSeq === null}
                      onClick={() => {
                        setInspectedLogSeq((curr) => {
                          if (curr === null) return null;
                          const idx = view.actionLog.findIndex((e) => e.seq === curr);
                          if (idx !== -1 && idx < view.actionLog.length - 1) {
                            return view.actionLog[idx + 1]!.seq;
                          }
                          return null;
                        });
                      }}
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      className="bw-btn bw-btn-ghost bw-btn-xs"
                      title="Exporter l'analyse de la partie (JSON)"
                      onClick={handleExportMatchAnalysis}
                    >
                      📥
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="bw-btn bw-btn-secondary bw-btn-xs bw-left-history-toggle"
                  onClick={() => setLeftHistoryOpen((v) => !v)}
                  aria-expanded={leftHistoryOpen}
                  title={leftHistoryOpen ? 'Réduire l’historique des coups' : 'Ouvrir l’historique des coups'}
                >
                  {leftHistoryOpen ? '▾ Réduire' : '▸ Ouvrir'}
                </button>
              </div>
            </div>

            {leftHistoryOpen && (
              <div className="bw-left-history-body">
                <div className="bw-left-history-col-headers" aria-hidden="true">
                  <span className="bw-lh-col-turn">Tour</span>
                  <span className="bw-lh-col-p1">🔴 Joueur 1</span>
                  <span className="bw-lh-col-p2">⚫ Joueur 2</span>
                </div>

                <div ref={leftHistoryScrollRef} className="bw-left-history-scroll">
                  {pairedTurnHistory.length === 0 ? (
                    <p className="bw-muted-small bw-left-history-empty">
                      Aucun coup joué — les déplacements, pièces révélées et captures s’afficheront ici tour par tour.
                    </p>
                  ) : (
                    pairedTurnHistory.map((row) => {
                      const isLatestTurn =
                        latestActionSeq !== null && row.latestSeq === latestActionSeq;
                      return (
                        <div
                          key={`turn-row-${row.turnNumber}`}
                          className={`bw-left-turn-row ${isLatestTurn ? 'bw-left-turn-row-latest' : ''}`}
                        >
                          <span className="bw-left-turn-num">#{row.turnNumber}</span>

                          <div className="bw-left-turn-cell bw-left-turn-cell-red">
                            {row.redMoves.length === 0 ? (
                              <span className="bw-lh-dash">—</span>
                            ) : (
                              row.redMoves.map((m) => {
                                const isLatestMove = m.seq === latestActionSeq;
                                const isInspected = m.seq === inspectedLogSeq;
                                return (
                                  <button
                                    key={m.seq}
                                    type="button"
                                    className={`bw-lh-move-chip bw-lh-move-red ${isLatestMove ? 'bw-lh-move-latest' : ''} ${isInspected ? 'bw-lh-move-inspected' : ''}`}
                                    onClick={() =>
                                      setInspectedLogSeq((curr) => (curr === m.seq ? null : m.seq))
                                    }
                                    title={`${m.fullText} (Cliquer pour analyser)`}
                                  >
                                    <span className="bw-lh-piece-tag">{m.pieceLabel}</span>
                                    <strong className="bw-lh-move-not">{m.compactMove}</strong>
                                    {m.importantTag && (
                                      <span
                                        className={`bw-lh-badge ${m.isCapture ? 'bw-lh-badge-capture' : 'bw-lh-badge-info'}`}
                                      >
                                        {m.importantTag}
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>

                          <div className="bw-left-turn-cell bw-left-turn-cell-black">
                            {row.blackMoves.length === 0 ? (
                              <span className="bw-lh-dash">…</span>
                            ) : (
                              row.blackMoves.map((m) => {
                                const isLatestMove = m.seq === latestActionSeq;
                                const isInspected = m.seq === inspectedLogSeq;
                                return (
                                  <button
                                    key={m.seq}
                                    type="button"
                                    className={`bw-lh-move-chip bw-lh-move-black ${isLatestMove ? 'bw-lh-move-latest' : ''} ${isInspected ? 'bw-lh-move-inspected' : ''}`}
                                    onClick={() =>
                                      setInspectedLogSeq((curr) => (curr === m.seq ? null : m.seq))
                                    }
                                    title={`${m.fullText} (Cliquer pour analyser)`}
                                  >
                                    <span className="bw-lh-piece-tag">{m.pieceLabel}</span>
                                    <strong className="bw-lh-move-not">{m.compactMove}</strong>
                                    {m.importantTag && (
                                      <span
                                        className={`bw-lh-badge ${m.isCapture ? 'bw-lh-badge-capture' : 'bw-lh-badge-info'}`}
                                      >
                                        {m.importantTag}
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Analyse détaillée d'un coup passé lorsqu'on clique dessus ou navigue avec ← / → (§10.D) */}
                {inspectedLogMeta && (
                  <div className="bw-left-history-inspector" role="status">
                    <div className="bw-lh-inspector-head">
                      <span>
                        🔍 <strong>Coup #{inspectedLogMeta.seq}</strong> • Tour #
                        {inspectedLogMeta.turnNumber} (
                        {inspectedLogMeta.actor === 'red' ? '🔴 Joueur 1' : '⚫ Joueur 2'})
                      </span>
                      <button
                        type="button"
                        className="bw-btn bw-btn-ghost bw-btn-xs"
                        onClick={() => setInspectedLogSeq(null)}
                      >
                        📡 Direct
                      </button>
                    </div>
                    <p className="bw-lh-inspector-text">{inspectedLogMeta.fullText}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <PieceDescriptionPanel
            viewerColor={viewerColor}
            phase={view.phase}
            inspectedCoord={inspectedSquare}
            piece={inspectedPiece}
            placementBrushChar={selectedBrushCharacter}
            onClearSelection={() => {
              setSelectedSquare(null);
              setInspectedSquare(null);
            }}
          />
          {view.phase === 'placement' ? (
            <div className="bw-panel">
              <h3>
                Placement Armée {viewerColor === 'red' ? 'Rouge 🔴' : 'Noire ⚫'} (
                {effectiveStagedPlacement.length}/{TOTAL_PIECES_PER_PLAYER})
              </h3>
              {ownPlacementConfirmed ? (
                <div className="bw-placement-locked-box">
                  <p>
                    <strong>✅ Placement validé et verrouillé (27/27)</strong>
                  </p>
                  <p className="bw-muted-small">
                    Votre armée est enregistrée et confidentielle. En attente de la validation de votre adversaire…
                  </p>
                </div>
              ) : (
                <p className="bw-muted-small">
                  Cliquez sur un personnage puis sur vos 3 rangées en surbrillance :
                </p>
              )}
              <div className="bw-roster-palette">
                {CHARACTER_TYPES.map((ch) => {
                  const placed = placedCounts[ch];
                  const max = ARMY_COMPOSITION[ch];
                  const remaining = max - placed;
                  return (
                    <button
                      key={ch}
                      type="button"
                      disabled={ownPlacementConfirmed}
                      className={`bw-palette-item ${selectedBrushCharacter === ch ? 'bw-palette-active' : ''} ${remaining === 0 ? 'bw-palette-done' : ''}`}
                      onClick={() => setSelectedBrushCharacter(ch)}
                    >
                      <span className="bw-palette-symbol">
                        <PieceArtwork character={ch} owner={viewerColor} size="sm" />
                      </span>
                      <span className="bw-palette-name">{CHARACTER_CATALOG[ch].name}</span>
                      <span className="bw-palette-count">
                        {remaining} restant{remaining > 1 ? 's' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="bw-placement-buttons">
                <button
                  type="button"
                  className="bw-btn bw-btn-secondary"
                  disabled={ownPlacementConfirmed}
                  onClick={() =>
                    setStagedPlacement(autoCompletePlacement(viewerColor, stagedPlacement))
                  }
                >
                  ⚡ Compléter auto (27/27)
                </button>
                <button
                  type="button"
                  className="bw-btn bw-btn-ghost"
                  disabled={ownPlacementConfirmed}
                  onClick={() => setStagedPlacement([])}
                >
                  🗑️ Vider
                </button>
                <button
                  type="button"
                  className="bw-btn bw-btn-primary"
                  disabled={
                    ownPlacementConfirmed ||
                    effectiveStagedPlacement.length !== TOTAL_PIECES_PER_PLAYER
                  }
                  onClick={() => handleConfirmPlacementEntries(effectiveStagedPlacement)}
                >
                  {ownPlacementConfirmed ? '🔒 Placement validé' : '✅ Valider mes 27 pièces'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Hand of Cards (§8) */}
              <div className="bw-panel">
                <div className="bw-panel-header-row">
                  <h3>🃏 Vos Cartes ({view.ownHand.length}/3)</h3>
                  <span className="bw-kill-counter-badge" title="Une carte piochée toutes les 3 éliminations (si < 3 cartes en main)">
                    Pioche : {view.ownKillCounterTowardCard}/3 éliminations
                  </span>
                </div>

                {view.ownHand.length === 0 ? (
                  <p className="bw-muted-small">
                    Aucune carte en main. Éliminez 3 pièces ennemies pour piocher !
                  </p>
                ) : (
                  <div className="bw-cards-list">
                    {view.ownHand.map((cardId, idx) => {
                      const dossier = CARD_DOSSIERS[cardId];
                      const isSelectedCard = activeCardInUse === cardId;
                      const isNewlyObtained = `${cardId}-${idx}` === highlightedNewCardKey;
                      return (
                        <div
                          key={`${cardId}-${idx}`}
                          className={`bw-card-item ${isSelectedCard ? 'bw-card-selected' : ''} ${isNewlyObtained ? 'bw-card-newly-obtained' : ''}`}
                        >
                          <div className="bw-card-top">
                            <span className="bw-card-title bw-card-title-art">
                              <CardArtwork card={cardId} size="sm" framed />
                              <span>{dossier.name}</span>
                              {isNewlyObtained && (
                                <span className="bw-new-card-badge">NOUVELLE !</span>
                              )}
                            </span>
                            <span className="bw-card-duration">{dossier.durationLabel}</span>
                          </div>
                          <p className="bw-card-desc">{dossier.effectDescription}</p>
                          <div className="bw-card-actions">
                            <button
                              type="button"
                              className={`bw-btn ${isSelectedCard ? 'bw-btn-ghost' : 'bw-btn-primary'} bw-btn-sm`}
                              disabled={!view.turn.canPlayCardNow}
                              onClick={() => handleOpenCardConfirm(cardId)}
                            >
                              {isSelectedCard ? '✕ Annuler le ciblage' : '🃏 Utiliser'}
                            </button>
                            <button
                              type="button"
                              className="bw-btn bw-btn-ghost bw-btn-xs"
                              onClick={() => setConfirmingCard(cardId)}
                              title={`Consulter la fiche détaillée de ${dossier.name}`}
                            >
                              ⓘ Fiche
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {activeCardInUse === 'espionnage' && (
                  <div className="bw-card-helper-box">
                    <p>
                      Sélectionnez 1 ou 2 pièces ennemies sur le plateau ({espionageSelectedIds.length}/2).
                    </p>
                    {espionageSelectedIds.length === 1 && (
                      <button
                        type="button"
                        className="bw-btn bw-btn-primary bw-btn-sm"
                        onClick={() =>
                          dispatchCardPlay({
                            card: 'espionnage',
                            targetEnemyPieceIds: espionageSelectedIds,
                          })
                        }
                      >
                        Confirmer sur 1 pièce
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>

        {/* Center Column: 9x9 Phaser 3 + Interactive Grid + Last Move Bar + Touch Inspector */}
        <main className="bw-board-center">
          {/* Persistent Last-Move Visual Summary Bar (§1.2 - §1.6) */}
          {view.phase !== 'placement' && (
            <div
              className={`bw-last-move-bar ${lastMoveSummary ? 'bw-last-move-bar-active' : ''}`}
              role="region"
              aria-label="Dernier déplacement effectué sur le plateau"
            >
              {lastMoveSummary ? (
                <>
                  <span className="bw-last-move-pill">{lastMoveSummary.badge}</span>
                  <span className="bw-last-move-main">{lastMoveSummary.mainText}</span>
                  {lastMoveSummary.detailText && (
                    <span className="bw-last-move-detail">{lastMoveSummary.detailText}</span>
                  )}
                  <span className="bw-last-move-legend">
                    <span className="bw-legend-dot bw-legend-from" /> Départ
                    <span className="bw-legend-dot bw-legend-to" /> Arrivée
                    {view.lastMove && view.lastMove.eliminatedCoords.length > 0 && (
                      <>
                        <span className="bw-legend-dot bw-legend-elim" /> Élimination
                      </>
                    )}
                  </span>
                </>
              ) : (
                <span className="bw-muted-small">
                  Aucun déplacement effectué pour le moment — le dernier coup restera affiché ici en permanence.
                </span>
              )}
            </div>
          )}

          <PhaserBoardCanvas
            phase={view.phase}
            viewerColor={viewerColor}
            isViewerTurn={isViewerTurn}
            isSpectator={mode === 'spectator'}
            opponentStatusLabel={opponentStatusLabel}
            dynamicBoardScale={settings.dynamicBoardScale ?? true}
            boardScale={settings.boardScale ?? 'normal'}
            recentlyMarkedCoord={recentlyMarkedCoord}
            pieces={view.pieces}
            stagedPlacement={effectiveStagedPlacement}
            selectedCoord={selectedSquare}
            highlightedMoves={highlightedMoves}
            highlightedCardSquares={highlightedCardSquares}
            highlightedTraqueurMarkCoords={highlightedTraqueurMarkCoords}
            selectedEspionageIds={espionageSelectedIds}
            guetteurReconCoords={view.guetteurReconCoords}
            ownTraps={view.ownTraps}
            lastMove={view.lastMove}
            annotationArrows={currentViewerAnnotations.arrows}
            annotationMarks={currentViewerAnnotations.marks}
            annotationModeActive={annotationModeActive}
            activeAnnotationColor={activeAnnotationColor}
            pendingArrowStart={pendingArrowStart}
            showCoordinates={settings.showCoordinates}
            showReconZones={settings.showReconZones}
            onSquareClick={handleBoardSquareClick}
            onTraqueurMarkTargetClick={(targetCoord) => {
              if (!selectedOwnPieceView || selectedOwnPieceView.character !== 'traqueur') {
                return;
              }
              const target = traqueurMarkTargets.find(
                (t) =>
                  t.position !== null &&
                  t.position.row === targetCoord.row &&
                  t.position.col === targetCoord.col,
              );
              if (target) {
                handleExecuteTraqueurMark(selectedOwnPieceView.id, target.id, targetCoord);
              }
            }}
            onUpsertArrow={handleUpsertPersonalArrow}
            onToggleSquareMark={handleTogglePersonalSquareMark}
            onRemoveArrow={handleRemovePersonalArrow}
          />

          {/* Disambiguation Prompt when 2 attack modes share a target square (e.g. Arbalétrier adjacent capture vs ranged shot) */}
          {pendingMoveDisambiguation && (
            <div className="bw-disambiguation-bar" role="dialog" aria-label="Choix du type d'action">
              <div className="bw-disambiguation-title">
                Plusieurs actions possibles vers{' '}
                <strong>{coordToNotation(pendingMoveDisambiguation.destination)}</strong> :
              </div>
              <div className="bw-disambiguation-actions">
                {pendingMoveDisambiguation.candidates.map((cand) => (
                  <button
                    key={cand.kind}
                    type="button"
                    className={`bw-btn bw-btn-sm ${cand.kind === 'crossbow_shot' ? 'bw-btn-primary' : 'bw-btn-secondary'}`}
                    onClick={() =>
                      dispatchPieceMove(
                        pendingMoveDisambiguation.pieceId,
                        pendingMoveDisambiguation.destination,
                        cand.kind,
                        pendingMoveDisambiguation.isCaptureTarget,
                      )
                    }
                  >
                    {cand.kind === 'crossbow_shot'
                      ? 'Tir d’arbalète (reste sur place • 1 tir / 3 tours)'
                      : cand.kind === 'capture_move'
                        ? 'Capture au corps à corps (se déplace)'
                        : cand.kind === 'piercing_strike'
                          ? 'Frappe traversante (cible arrière)'
                          : `Action (${cand.kind})`}
                  </button>
                ))}
                <button
                  type="button"
                  className="bw-btn bw-btn-ghost bw-btn-sm"
                  onClick={() => setPendingMoveDisambiguation(null)}
                >
                  ✕ Annuler
                </button>
              </div>
            </div>
          )}

          {/* Contextual Controls Strip for Selected Special Units (Traqueur Mark & Arbalétrier Cadence) */}
          {selectedOwnPieceView &&
            activeCardInUse === null &&
            (selectedOwnPieceView.character === 'traqueur' ||
              selectedOwnPieceView.character === 'arbaletrier') && (
              <div className="bw-unit-ability-bar" role="region" aria-label="Capacité spéciale de la pièce">
                {selectedOwnPieceView.character === 'traqueur' && (
                  <>
                    <div className="bw-unit-ability-info">
                      <strong>Traqueur — Ciblage Direct sur l’Échiquier (0 action) :</strong>{' '}
                      {traqueurMarkModePieceId === selectedOwnPieceView.id ? (
                        <span className="bw-ability-accent">
                          🎯 MODE CIBLAGE ACTIF — Cliquez directement sur un ennemi révélé en surbrillance violette sur l’échiquier (1–4 cases H/V) !
                        </span>
                      ) : traqueurMarkTargets.length > 0 ? (
                        <span className="bw-ability-accent">
                          🎯 {traqueurMarkTargets.length} cible(s) révélée(s) à portée (1–4 cases H/V) — cliquez sur « 🎯 Cibler » puis sur le pion ennemi sur l’échiquier (ou cliquez-le directement) pour étendre votre portée à 4 cases !
                        </span>
                      ) : selectedOwnPieceView.traqueurHasActiveMarkVisible ? (
                        <span>
                          Cible traquée — Poursuite jusqu’à 4 cases pour l’éliminer :{' '}
                          <strong>ACTIVE !</strong>
                        </span>
                      ) : (
                        <span>
                          Aucune cible révélée à portée (1–4 cases H/V sans obstacle). Dès qu’un ennemi est révélé à portée, ciblez-le sur l’échiquier pour passer de 2 à 4 cases.
                        </span>
                      )}
                    </div>
                    {traqueurMarkTargets.length > 0 && (
                      <div className="bw-unit-ability-actions" style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className={`bw-btn bw-btn-xs ${
                            traqueurMarkModePieceId === selectedOwnPieceView.id
                              ? 'bw-btn-secondary'
                              : 'bw-btn-primary'
                          }`}
                          onClick={() => {
                            const nextMode =
                              traqueurMarkModePieceId === selectedOwnPieceView.id
                                ? null
                                : selectedOwnPieceView.id;
                            setTraqueurMarkModePieceId(nextMode);
                            playTacticalSfx('select');
                          }}
                        >
                          {traqueurMarkModePieceId === selectedOwnPieceView.id
                            ? '✕ Annuler le ciblage'
                            : '🎯 Cibler sur l’échiquier (0 PA)'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {selectedOwnPieceView.character === 'arbaletrier' && (
                  <div className="bw-unit-ability-info">
                    <strong>Arbalétrier — Tir (portée 1–3, 8 dir. • 1 tir / 3 tours) :</strong>{' '}
                    {selectedOwnPieceView.arbaletrierCooldownTurnsVisible &&
                    selectedOwnPieceView.arbaletrierCooldownTurnsVisible > 0 ? (
                      <span className="bw-ability-cooldown">
                        En recharge : encore {selectedOwnPieceView.arbaletrierCooldownTurnsVisible}{' '}
                        tour(s) personnel(s) avant le prochain tir (déplacement 1 case H/V autorisé).
                      </span>
                    ) : (
                      <span className="bw-ability-ready">
                        Tir prêt ! Cliquez sur un ennemi ciblé (violet) pour tirer sans bouger
                        (recharge ensuite pendant 2 de vos tours personnels, prêt au 3e).
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* Collapsible Personal Tactical Annotations Popover triggered from bottom command bar */}
          {annotationsOpen && (
            <div
              className="bw-annotation-toolbar bw-annotation-popover bw-annotation-toolbar-active"
              role="region"
              aria-label="Barre d'annotations tactiques personnelles"
            >
              <div className="bw-anno-row-main">
                <div className="bw-anno-tools" role="group" aria-label="Outil d'annotation tactile">
                  <button
                    type="button"
                    className={`bw-anno-tool-btn ${annotationModeActive && annotationTool === 'arrow' ? 'bw-anno-tool-active' : ''}`}
                    onClick={() => {
                      setAnnotationTool('arrow');
                      setAnnotationModeActive(true);
                      setPendingArrowStart(null);
                    }}
                  >
                    ↗️ Flèche
                  </button>
                  <button
                    type="button"
                    className={`bw-anno-tool-btn ${annotationModeActive && annotationTool === 'square' ? 'bw-anno-tool-active' : ''}`}
                    onClick={() => {
                      setAnnotationTool('square');
                      setAnnotationModeActive(true);
                      setPendingArrowStart(null);
                    }}
                  >
                    🟩 Case
                  </button>
                  <button
                    type="button"
                    className={`bw-anno-tool-btn ${annotationModeActive && annotationTool === 'erase' ? 'bw-anno-tool-active' : ''}`}
                    onClick={() => {
                      setAnnotationTool('erase');
                      setAnnotationModeActive(true);
                      setPendingArrowStart(null);
                    }}
                  >
                    🧹 Gomme
                  </button>
                </div>

                <div className="bw-anno-colors" role="group" aria-label="Couleur tactique">
                  {(
                    [
                      { id: 'red', label: 'Rouge (Attaque)' },
                      { id: 'green', label: 'Vert (Déplacement)' },
                      { id: 'blue', label: 'Bleu (Stratégie)' },
                      { id: 'yellow', label: 'Jaune (Attention)' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-label={c.label}
                      title={c.label}
                      className={`bw-anno-color-dot bw-anno-dot-${c.id} ${activeAnnotationColor === c.id ? 'bw-anno-dot-selected' : ''}`}
                      onClick={() => setActiveAnnotationColor(c.id)}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  className={`bw-anno-autoclear-btn ${autoClearAnnotationsOnMove ? 'bw-anno-autoclear-on' : ''}`}
                  onClick={() => setAutoClearAnnotationsOnMove((v) => !v)}
                >
                  {autoClearAnnotationsOnMove ? '✅ Auto-effacer' : '↺ Garder'}
                </button>

                <button
                  type="button"
                  className="bw-btn bw-btn-ghost bw-btn-xs"
                  disabled={currentViewerAnnotationCount === 0}
                  onClick={handleClearViewerAnnotations}
                >
                  🗑️ ({currentViewerAnnotationCount})
                </button>

                <button
                  type="button"
                  className="bw-btn bw-btn-ghost bw-btn-xs"
                  onClick={() => {
                    setAnnotationsOpen(false);
                    setAnnotationModeActive(false);
                    setPendingArrowStart(null);
                  }}
                >
                  ✕
                </button>
              </div>
              <div className="bw-anno-hint-row">
                <span>
                  {annotationModeActive
                    ? annotationTool === 'arrow'
                      ? pendingArrowStart
                        ? `Départ ${coordToNotation(pendingArrowStart)} choisi — touchez la case d’arrivée.`
                        : 'Touchez Départ puis Arrivée sur le plateau.'
                      : annotationTool === 'square'
                        ? 'Touchez une case pour appliquer/retirer la couleur.'
                        : 'Touchez une case ou flèche à effacer.'
                    : 'PC : clic droit glissé = flèche • clic droit = case • clic sur flèche = effacer.'}
                </span>
              </div>
            </div>
          )}

          {/* Mobile & Tablet Compact Piece Dossier Slot (desktop shows full dossier in left sidebar) */}
          <div className="bw-mobile-piece-dossier-slot">
            <PieceDescriptionPanel
              viewerColor={viewerColor}
              phase={view.phase}
              inspectedCoord={inspectedSquare}
              piece={inspectedPiece}
              placementBrushChar={selectedBrushCharacter}
              compact
              onClearSelection={() => {
                setSelectedSquare(null);
                setInspectedSquare(null);
              }}
            />
          </div>

          {/* Mobile Quick Placement / Quick Card Strip right below the board */}
          <div className="bw-mobile-quick-strip">
            {view.phase === 'placement' ? (
              <div className="bw-mobile-placement-quick">
                {ownPlacementConfirmed ? (
                  <div className="bw-mobile-placement-locked">
                    <strong>✅ Placement validé (27/27)</strong> —{' '}
                    <span>En attente de l’autre joueur…</span>
                  </div>
                ) : (
                  <>
                    <div className="bw-mobile-placement-scroll">
                      {CHARACTER_TYPES.map((ch) => {
                        const remaining = ARMY_COMPOSITION[ch] - placedCounts[ch];
                        return (
                          <button
                            key={ch}
                            type="button"
                            className={`bw-mobile-brush-chip ${selectedBrushCharacter === ch ? 'bw-mobile-brush-active' : ''} ${remaining === 0 ? 'bw-palette-done' : ''}`}
                            onClick={() => setSelectedBrushCharacter(ch)}
                          >
                            <PieceArtwork character={ch} owner={viewerColor} size="xs" />
                            <span>{CHARACTER_CATALOG[ch].name}</span>
                            <strong>{remaining}</strong>
                          </button>
                        );
                      })}
                    </div>
                    <div className="bw-mobile-placement-actions">
                      <button
                        type="button"
                        className="bw-btn bw-btn-secondary bw-btn-sm"
                        onClick={() =>
                          setStagedPlacement(autoCompletePlacement(viewerColor, stagedPlacement))
                        }
                      >
                        ⚡ Auto (27/27)
                      </button>
                      <button
                        type="button"
                        className="bw-btn bw-btn-ghost bw-btn-sm"
                        onClick={() => setStagedPlacement([])}
                      >
                        🗑️ Vider
                      </button>
                      <button
                        type="button"
                        className="bw-btn bw-btn-primary bw-btn-sm"
                        disabled={effectiveStagedPlacement.length !== TOTAL_PIECES_PER_PLAYER}
                        onClick={() => handleConfirmPlacementEntries(effectiveStagedPlacement)}
                      >
                        ✅ Valider ({effectiveStagedPlacement.length}/27)
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="bw-mobile-cards-quick">
                <span className="bw-mobile-cards-label">
                  🃏 Main ({view.ownHand.length}/3) • Pioche {view.ownKillCounterTowardCard}/3
                </span>
                {view.ownHand.length === 0 ? (
                  <span className="bw-muted-small">Aucune carte en main</span>
                ) : (
                  <div className="bw-mobile-cards-chips">
                    {view.ownHand.map((cardId, idx) => {
                      const dossier = CARD_DOSSIERS[cardId];
                      const isSelected = activeCardInUse === cardId;
                      const isNewlyObtained = `${cardId}-${idx}` === highlightedNewCardKey;
                      return (
                        <button
                          key={`mob-${cardId}-${idx}`}
                          type="button"
                          className={`bw-mobile-card-chip ${isSelected ? 'bw-mobile-card-chip-active' : ''} ${isNewlyObtained ? 'bw-card-newly-obtained' : ''}`}
                          onClick={() => {
                            if (view.turn.canPlayCardNow) {
                              handleOpenCardConfirm(cardId);
                            } else {
                              setConfirmingCard(cardId);
                            }
                          }}
                        >
                          <CardArtwork card={cardId} size="xs" />
                          <span>{dossier.name}</span>
                          {isNewlyObtained && <span className="bw-new-chip-dot">★</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Single-Window Contextual In-Game Guide placed below board so board stays top-center */}
          {activeContextualTip && (
            <div className="bw-contextual-tip-bar" role="status" aria-live="polite">
              <div className="bw-contextual-tip-left">
                {activeContextualTip.relatedCharacter && (
                  <PieceArtwork
                    character={activeContextualTip.relatedCharacter}
                    owner={viewerColor}
                    size="sm"
                  />
                )}
                <div className="bw-contextual-tip-copy">
                  <div className="bw-contextual-tip-meta">
                    <span className="bw-contextual-tip-pill">{activeContextualTip.badge}</span>
                    <strong>{activeContextualTip.title}</strong>
                  </div>
                  <p>{activeContextualTip.message}</p>
                </div>
              </div>
              <button
                type="button"
                className="bw-btn bw-btn-secondary bw-btn-sm"
                onClick={() =>
                  setDismissedContextualIds(dismissContextualTip(activeContextualTip.id))
                }
              >
                ✓ Compris
              </button>
            </div>
          )}
        </main>

        {/* Right Sidebar: Tabbed Information Hub (§4.4 — Partie | Historique | Aide, plus Pièce/Cartes en tablette) */}
        <aside className="bw-sidebar bw-sidebar-right">
          <div className="bw-panel bw-right-hub-panel">
            <div className="bw-right-hub-tabs" role="tablist" aria-label="Onglets d'information de la partie">
              <button
                type="button"
                role="tab"
                aria-selected={tabletSideTab === 'piece'}
                className={`bw-right-tab-btn bw-tablet-only-tab${tabletSideTab === 'piece' ? ' active' : ''}`}
                onClick={() => setTabletSideTab('piece')}
              >
                ♟️ Pièce
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tabletSideTab === 'cards'}
                className={`bw-right-tab-btn bw-tablet-only-tab${tabletSideTab === 'cards' ? ' active' : ''}`}
                onClick={() => setTabletSideTab('cards')}
              >
                {view.phase === 'placement' ? `♟️ Armée (${effectiveStagedPlacement.length}/27)` : `🃏 Cartes (${view.ownHand.length}/3)`}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightPanelTab === 'match' && tabletSideTab === 'match'}
                className={`bw-right-tab-btn${(rightPanelTab === 'match' && tabletSideTab === 'match') || (tabletSideTab !== 'piece' && tabletSideTab !== 'cards' && rightPanelTab === 'match') ? ' active' : ''}`}
                onClick={() => {
                  setRightPanelTab('match');
                  setTabletSideTab('match');
                }}
              >
                📊 Partie
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightPanelTab === 'history' || tabletSideTab === 'history'}
                className={`bw-right-tab-btn${(rightPanelTab === 'history' && tabletSideTab !== 'piece' && tabletSideTab !== 'cards') || tabletSideTab === 'history' ? ' active' : ''}`}
                onClick={() => {
                  setRightPanelTab('history');
                  setTabletSideTab('history');
                }}
              >
                📜 Historique ({view.actionLog.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightPanelTab === 'help' || tabletSideTab === 'help'}
                className={`bw-right-tab-btn${(rightPanelTab === 'help' && tabletSideTab !== 'piece' && tabletSideTab !== 'cards') || tabletSideTab === 'help' ? ' active' : ''}`}
                onClick={() => {
                  setRightPanelTab('help');
                  setTabletSideTab('help');
                }}
              >
                📖 Aide
              </button>
            </div>

            <div className="bw-right-hub-body">
              {/* Tablet-only quick subviews for Pièce & Cartes/Placement when left sidebar collapses */}
              {tabletSideTab === 'piece' && (
                <div className="bw-tablet-only-pane">
                  <PieceDescriptionPanel
                    viewerColor={viewerColor}
                    phase={view.phase}
                    inspectedCoord={inspectedSquare}
                    piece={inspectedPiece}
                    placementBrushChar={selectedBrushCharacter}
                    onClearSelection={() => {
                      setSelectedSquare(null);
                      setInspectedSquare(null);
                    }}
                  />
                </div>
              )}

              {tabletSideTab === 'cards' && (
                <div className="bw-tablet-only-pane">
                  {view.phase === 'placement' ? (
                    <div>
                      <p className="bw-muted-small">
                        Pièces placées : <strong>{effectiveStagedPlacement.length}/27</strong>
                      </p>
                      <div className="bw-roster-palette">
                        {CHARACTER_TYPES.map((ch) => {
                          const remaining = ARMY_COMPOSITION[ch] - placedCounts[ch];
                          return (
                            <button
                              key={`tab-${ch}`}
                              type="button"
                              disabled={ownPlacementConfirmed}
                              className={`bw-palette-item ${selectedBrushCharacter === ch ? 'bw-palette-active' : ''} ${remaining === 0 ? 'bw-palette-done' : ''}`}
                              onClick={() => setSelectedBrushCharacter(ch)}
                            >
                              <span className="bw-palette-symbol">
                                <PieceArtwork character={ch} owner={viewerColor} size="xs" />
                              </span>
                              <span className="bw-palette-name">{CHARACTER_CATALOG[ch].name}</span>
                              <span className="bw-palette-count">{remaining}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="bw-placement-buttons">
                        <button
                          type="button"
                          className="bw-btn bw-btn-secondary bw-btn-sm"
                          disabled={ownPlacementConfirmed}
                          onClick={() =>
                            setStagedPlacement(autoCompletePlacement(viewerColor, stagedPlacement))
                          }
                        >
                          ⚡ Auto (27/27)
                        </button>
                        <button
                          type="button"
                          className="bw-btn bw-btn-primary bw-btn-sm"
                          disabled={
                            ownPlacementConfirmed ||
                            effectiveStagedPlacement.length !== TOTAL_PIECES_PER_PLAYER
                          }
                          onClick={() => handleConfirmPlacementEntries(effectiveStagedPlacement)}
                        >
                          ✅ Valider ({effectiveStagedPlacement.length}/27)
                        </button>
                      </div>
                    </div>
                  ) : view.ownHand.length === 0 ? (
                    <p className="bw-muted-small">
                      Aucune carte en main. Éliminez 3 pièces ennemies pour piocher ({view.ownKillCounterTowardCard}/3).
                    </p>
                  ) : (
                    <div className="bw-cards-list">
                      {view.ownHand.map((cardId, idx) => {
                        const dossier = CARD_DOSSIERS[cardId];
                        const isSelectedCard = activeCardInUse === cardId;
                        return (
                          <div key={`tab-${cardId}-${idx}`} className="bw-card-item">
                            <div className="bw-card-top">
                              <span className="bw-card-title bw-card-title-art">
                                <CardArtwork card={cardId} size="sm" framed />
                                <span>{dossier.name}</span>
                              </span>
                              <span className="bw-card-duration">{dossier.durationLabel}</span>
                            </div>
                            <p className="bw-card-desc">{dossier.effectDescription}</p>
                            <div className="bw-card-actions">
                              <button
                                type="button"
                                className={`bw-btn ${isSelectedCard ? 'bw-btn-ghost' : 'bw-btn-primary'} bw-btn-xs`}
                                disabled={!view.turn.canPlayCardNow}
                                onClick={() => handleOpenCardConfirm(cardId)}
                              >
                                {isSelectedCard ? '✕ Annuler' : '🃏 Utiliser'}
                              </button>
                              <button
                                type="button"
                                className="bw-btn bw-btn-ghost bw-btn-xs"
                                onClick={() => setConfirmingCard(cardId)}
                              >
                                ⓘ Fiche
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ONGLET PARTIE : Infos en direct + Cimetière Confidentiel + Cartes jouées */}
              {((tabletSideTab !== 'piece' && tabletSideTab !== 'cards' && rightPanelTab === 'match') ||
                tabletSideTab === 'match') && (
                <div className="bw-right-tab-pane">
                  <div className="bw-compact-subblock">
                    <div className="bw-panel-header-row">
                      <h4>📡 État & Reconnaissance</h4>
                      <span className="bw-kill-counter-badge">
                        Pioche : {view.ownKillCounterTowardCard}/3
                      </span>
                    </div>
                    <ul className="bw-status-list bw-status-list-compact">
                      <li>
                        Brouillard :{' '}
                        <strong>
                          Rouge {view.fogActiveByPlayer.red ? '🌫️ ACTIF' : 'Non'} • Noir{' '}
                          {view.fogActiveByPlayer.black ? '🌫️ ACTIF' : 'Non'}
                        </strong>
                      </li>
                      <li>
                        Guetteurs : <strong>{view.guetteurReconCoords.length} case(s)</strong> • Pièges :{' '}
                        <strong>{view.totalActiveTrapNotifications}</strong>
                      </li>
                      <li>
                        Main adverse : <strong>{view.opponentHandCount}/3</strong>
                        {view.ownBlockCooldownTurns > 0 && ` • Recharge Block : ${view.ownBlockCooldownTurns}T`}
                      </li>
                      {(() => {
                        const ownTraq = view.pieces.find(
                          (p) => p.owner === viewerColor && p.character === 'traqueur',
                        );
                        const markedEnemy = view.pieces.find(
                          (p) => p.owner !== viewerColor && p.traqueurMarkedByViewer,
                        );
                        const ownArb = view.pieces.find(
                          (p) => p.owner === viewerColor && p.character === 'arbaletrier',
                        );
                        return (
                          <>
                            {ownTraq && (
                              <li>
                                Traqueur :{' '}
                                <strong>
                                  {markedEnemy
                                    ? `Cible ${coordToNotation(markedEnemy.position)} (${ownTraq.traqueurPursuitReadyVisible ? 'Poursuite +1 PRÊTE' : 'Tour suivant'})`
                                    : 'Aucune cible (0 PA)'}
                                </strong>
                              </li>
                            )}
                            {ownArb && (
                              <li>
                                Arbalétrier :{' '}
                                <strong>
                                  {ownArb.arbaletrierCooldownTurnsVisible &&
                                  ownArb.arbaletrierCooldownTurnsVisible > 0
                                    ? `Recharge ${ownArb.arbaletrierCooldownTurnsVisible} tour(s)`
                                    : 'Tir PRÊT (1 / 3 tours)'}
                                </strong>
                              </li>
                            )}
                          </>
                        );
                      })()}
                    </ul>
                  </div>

                  <div className="bw-compact-subblock">
                    <h4>⚰️ Cimetière Confidentiel (§4.4)</h4>
                    <div className="bw-graveyard-section">
                      <h5>Pertes Adverses ({enemyGraveyard.length})</h5>
                      {enemyGraveyard.length === 0 ? (
                        <p className="bw-muted-small">Aucune pièce adverse éliminée.</p>
                      ) : (
                        <div className="bw-graveyard-chips">
                          {enemyGraveyard.map((g) => (
                            <span
                              key={g.pieceId}
                              className={`bw-grave-chip ${g.known ? 'bw-grave-known' : 'bw-grave-anonymous'}`}
                            >
                              <PieceArtwork
                                character={g.known && g.character ? g.character : 'secret'}
                                owner={viewerColor === 'red' ? 'black' : 'red'}
                                size="xs"
                              />{' '}
                              <span>{g.known && g.character ? g.label : 'Pièce éliminée'}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bw-graveyard-section">
                      <h5>Vos Pertes ({ownGraveyard.length})</h5>
                      {ownGraveyard.length === 0 ? (
                        <p className="bw-muted-small">Aucune perte dans votre armée.</p>
                      ) : (
                        <div className="bw-graveyard-chips">
                          {ownGraveyard.map((g) => {
                            const selectableForRes =
                              activeCardInUse === 'resurrection' &&
                              g.character !== null &&
                              isCardAllowedOnCharacter('resurrection', g.character);
                            return (
                              <button
                                key={g.pieceId}
                                type="button"
                                disabled={!selectableForRes}
                                className={`bw-grave-chip bw-grave-own ${selectedGraveyardPieceId === g.pieceId ? 'bw-grave-selected' : ''}`}
                                onClick={() => {
                                  if (selectableForRes) {
                                    setSelectedGraveyardPieceId(g.pieceId);
                                  }
                                }}
                              >
                                {g.character && (
                                  <PieceArtwork character={g.character} owner={viewerColor} size="xs" />
                                )}{' '}
                                <span>{g.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {view.cardNotifications.length > 0 && (
                    <div className="bw-compact-subblock">
                      <div className="bw-panel-header-row">
                        <h4>🔔 Cartes récentes ({view.cardNotifications.length})</h4>
                        <button
                          type="button"
                          className="bw-btn bw-btn-ghost bw-btn-xs"
                          onClick={() => setShowCardHistoryModal(true)}
                        >
                          Tout voir
                        </button>
                      </div>
                      <p className="bw-muted-small bw-recent-card-row" style={{ margin: 0 }}>
                        {view.cardNotifications[view.cardNotifications.length - 1]?.card && (
                          <CardArtwork
                            card={view.cardNotifications[view.cardNotifications.length - 1]!.card}
                            size="xs"
                            framed
                          />
                        )}
                        <span>
                          <strong>
                            {view.cardNotifications[view.cardNotifications.length - 1]?.cardName}
                          </strong>{' '}
                          — {view.cardNotifications[view.cardNotifications.length - 1]?.consequenceText}
                        </span>
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* ONGLET HISTORIQUE */}
              {((tabletSideTab !== 'piece' && tabletSideTab !== 'cards' && rightPanelTab === 'history') ||
                tabletSideTab === 'history') && (
                <div className="bw-right-tab-pane">
                  <div className="bw-action-log bw-action-log-tabbed">
                    {view.actionLog.length === 0 ? (
                      <p className="bw-muted-small">En attente du déploiement...</p>
                    ) : (
                      [...view.actionLog].reverse().map((entry) => {
                        const evMeta = EVENT_TYPE_META[entry.eventType ?? 'PIECE_MOVED'];
                        const timeStr = new Date(entry.timestampMs).toLocaleTimeString('fr-FR', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        });
                        return (
                          <div key={entry.seq} className={`bw-log-entry ${evMeta.colorClass}`}>
                            <div className="bw-log-entry-head">
                              <span className="bw-log-seq">#{entry.seq}</span>
                              {entry.cardNotification && (
                                <CardArtwork card={entry.cardNotification.card} size="xs" />
                              )}
                              <span className="bw-log-type-badge">
                                {evMeta.icon} {evMeta.label}
                              </span>
                              <span className={`bw-log-actor bw-log-${entry.actor}`}>
                                {entry.actor === 'red' ? '🔴' : '⚫'} T{entry.turnNumber}
                              </span>
                              <span className="bw-log-time">{timeStr}</span>
                            </div>
                            <div className="bw-log-entry-body">{entry.text}</div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* ONGLET AIDE EN DIRECT */}
              {((tabletSideTab !== 'piece' && tabletSideTab !== 'cards' && rightPanelTab === 'help') ||
                tabletSideTab === 'help') && (
                <div className="bw-right-tab-pane">
                  <input
                    type="search"
                    className="bw-learn-search-input"
                    value={rightHelpQuery}
                    onChange={(e) => setRightHelpQuery(e.target.value)}
                    placeholder="Chercher pièce ou règle (ex : Colosse, Tir…)"
                    aria-label="Rechercher dans l'aide rapide"
                  />
                  <div className="bw-right-help-results">
                    {rightHelpMatches.pieces.slice(0, rightHelpQuery.trim() ? 6 : 3).map((p) => (
                      <div key={p.id} className="bw-right-help-card">
                        <div className="bw-right-help-card-head">
                          <PieceArtwork character={p.id} owner={viewerColor} size="xs" />
                          <strong>{p.name}</strong>
                        </div>
                        <p className="bw-muted-small" style={{ margin: '0.18rem 0 0' }}>
                          {p.movements}
                        </p>
                      </div>
                    ))}
                    {rightHelpMatches.rules.slice(0, rightHelpQuery.trim() ? 4 : 2).map((r) => (
                      <div key={r.id} className="bw-right-help-card">
                        <strong>
                          {r.badge} {r.title}
                        </strong>
                        <p className="bw-muted-small" style={{ margin: '0.18rem 0 0' }}>
                          {r.summary}
                        </p>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="bw-btn bw-btn-primary bw-btn-sm"
                    onClick={() => setShowInGameRulesModal(true)}
                  >
                    🎓 Ouvrir le Guide Complet & Démos
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Bottom Contextual Commands Bar (§4.1 — quick commands, Traqueur/Arbalétrier/Annotations/Tutoriels) */}
      <footer className="bw-game-bottombar" role="region" aria-label="Commandes contextuelles de partie">
        <div className="bw-bottombar-context">
          {view.phase === 'placement' ? (
            ownPlacementConfirmed ? (
              <span className="bw-muted-small">
                ✅ Placement validé — en attente de votre adversaire…
              </span>
            ) : (
              <>
                <span className="bw-muted-small">
                  Pièce active : <strong>{CHARACTER_CATALOG[selectedBrushCharacter].name}</strong> ({effectiveStagedPlacement.length}/27)
                </span>
                <button
                  type="button"
                  className="bw-btn bw-btn-secondary bw-btn-xs"
                  onClick={() =>
                    setStagedPlacement(autoCompletePlacement(viewerColor, stagedPlacement))
                  }
                >
                  ⚡ Auto
                </button>
                <button
                  type="button"
                  className="bw-btn bw-btn-primary bw-btn-xs"
                  disabled={effectiveStagedPlacement.length !== TOTAL_PIECES_PER_PLAYER}
                  onClick={() => handleConfirmPlacementEntries(effectiveStagedPlacement)}
                >
                  ✅ Valider 27/27
                </button>
              </>
            )
          ) : view.phase === 'playing' && view.turn.activePlayer === viewerColor ? (
            selectedOwnPieceView?.character === 'traqueur' ? (
              <>
                <span className="bw-muted-small">
                  <strong>Traqueur :</strong>{' '}
                  {traqueurMarkModePieceId === selectedOwnPieceView.id
                    ? '🎯 Cliquez directement sur l’ennemi révélé sur l’échiquier pour le cibler (0 PA)'
                    : traqueurMarkTargets.length > 0
                      ? `🎯 ${traqueurMarkTargets.length} cible(s) révélée(s) (1–4 cases H/V) — cliquez sur l’échiquier pour cibler (0 PA)`
                      : selectedOwnPieceView.traqueurHasActiveMarkVisible
                        ? 'Poursuite 4 cases ACTIVE'
                        : 'Portée 2 cases H/V (aucune cible révélée à 1–4 cases)'}
                </span>
                {traqueurMarkTargets.length > 0 && (
                  <button
                    type="button"
                    className={`bw-btn bw-btn-xs ${
                      traqueurMarkModePieceId === selectedOwnPieceView.id
                        ? 'bw-btn-secondary'
                        : 'bw-btn-primary'
                    }`}
                    onClick={() => {
                      setTraqueurMarkModePieceId((curr) =>
                        curr === selectedOwnPieceView.id ? null : selectedOwnPieceView.id,
                      );
                      playTacticalSfx('select');
                    }}
                  >
                    {traqueurMarkModePieceId === selectedOwnPieceView.id
                      ? '✕ Annuler'
                      : '🎯 Cibler (0 PA)'}
                  </button>
                )}
              </>
            ) : selectedOwnPieceView?.character === 'arbaletrier' ? (
              <span className="bw-muted-small">
                <strong>Arbalétrier :</strong>{' '}
                {selectedOwnPieceView.arbaletrierCooldownTurnsVisible &&
                selectedOwnPieceView.arbaletrierCooldownTurnsVisible > 0
                  ? `Tir en recharge (${selectedOwnPieceView.arbaletrierCooldownTurnsVisible} tour(s) perso restant(s))`
                  : 'Tir à distance 1–3 cases PRÊT (1 / 3 tours)'}
              </span>
            ) : (
              <span className="bw-muted-small">
                🟢 À votre tour — cliquez sur un de vos pions pour déplacer, attaquer ou inspecter.
              </span>
            )
          ) : (
            <span className="bw-muted-small">
              {view.phase === 'finished'
                ? '🏁 Partie terminée.'
                : '⏳ En attente du coup adverse — cliquez sur n’importe quel pion pour l’inspecter.'}
            </span>
          )}
        </div>

        <div className="bw-bottombar-actions">
          <button
            type="button"
            className={`bw-btn bw-btn-xs ${leftHistoryOpen ? 'bw-btn-primary' : 'bw-btn-secondary'}`}
            onClick={() => setLeftHistoryOpen((v) => !v)}
            title="Ouvrir ou réduire le panneau d'historique des coups à gauche"
          >
            📜 Coups ({view.actionLog.length})
          </button>
          <button
            type="button"
            className={`bw-btn bw-btn-xs ${annotationsOpen || annotationModeActive ? 'bw-btn-primary' : 'bw-btn-secondary'}`}
            onClick={() => setAnnotationsOpen((v) => !v)}
            title="Ouvrir les annotations tactiques personnelles (flèches & cases)"
          >
            ✏️ Annotations{currentViewerAnnotationCount > 0 ? ` (${currentViewerAnnotationCount})` : ''}
          </button>
          <button
            type="button"
            className="bw-btn bw-btn-secondary bw-btn-xs"
            onClick={() => setShowInGameRulesModal(true)}
            title="Consulter l'encyclopédie et les règles sans quitter la partie"
          >
            🎓 Tutoriels & Règles
          </button>
        </div>
      </footer>

      {/* Dedicated Mobile Bottom Game Dock (§3.4 - §3.6) */}
      <nav className="bw-mobile-game-dock" aria-label="Menu tactique mobile">
        <button
          type="button"
          className={`bw-mobile-dock-btn ${mobileDrawer === 'cards' ? 'bw-mobile-dock-active' : ''} ${highlightedNewCardKey && view.phase !== 'placement' ? 'bw-mobile-dock-new-card' : ''}`}
          onClick={() => setMobileDrawer(mobileDrawer === 'cards' ? 'none' : 'cards')}
        >
          <span className="bw-mobile-dock-icon">
            {view.phase === 'placement' ? <PieceArtwork character="soldat" owner={viewerColor} size="xs" /> : '🃏'}
          </span>
          <span className="bw-mobile-dock-label">
            {view.phase === 'placement'
              ? ownPlacementConfirmed
                ? 'Validé ✓'
                : `Armée (${effectiveStagedPlacement.length}/27)`
              : `Cartes (${view.ownHand.length}/3)`}
          </span>
          {highlightedNewCardKey && view.phase !== 'placement' && (
            <span className="bw-mobile-dock-pulse-dot" aria-label="Nouvelle carte" />
          )}
        </button>

        <button
          type="button"
          className={`bw-mobile-dock-btn ${mobileDrawer === 'log' ? 'bw-mobile-dock-active' : ''}`}
          onClick={() => setMobileDrawer(mobileDrawer === 'log' ? 'none' : 'log')}
        >
          <span className="bw-mobile-dock-icon">📜</span>
          <span className="bw-mobile-dock-label">Historique ({view.actionLog.length})</span>
        </button>

        <button
          type="button"
          className={`bw-mobile-dock-btn ${mobileDrawer === 'graveyard' ? 'bw-mobile-dock-active' : ''}`}
          onClick={() => setMobileDrawer(mobileDrawer === 'graveyard' ? 'none' : 'graveyard')}
        >
          <span className="bw-mobile-dock-icon">⚰️</span>
          <span className="bw-mobile-dock-label">Cimetière ({view.graveyard.length})</span>
        </button>

        <button
          type="button"
          className={`bw-mobile-dock-btn ${mobileDrawer === 'effects' ? 'bw-mobile-dock-active' : ''}`}
          onClick={() => setMobileDrawer(mobileDrawer === 'effects' ? 'none' : 'effects')}
        >
          <span className="bw-mobile-dock-icon">📡</span>
          <span className="bw-mobile-dock-label">
            Effets ({view.cardNotifications.length})
          </span>
        </button>

        <button
          type="button"
          className={`bw-mobile-dock-btn ${mobileDrawer === 'menu' ? 'bw-mobile-dock-active' : ''}`}
          onClick={() => setMobileDrawer(mobileDrawer === 'menu' ? 'none' : 'menu')}
        >
          <span className="bw-mobile-dock-icon">📖</span>
          <span className="bw-mobile-dock-label">Options</span>
        </button>
      </nav>

      {/* Sliding Mobile Bottom Drawer (§3.6) */}
      {mobileDrawer !== 'none' && (
        <div className="bw-mobile-drawer-backdrop" onClick={() => setMobileDrawer('none')}>
          <div className="bw-mobile-drawer-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="bw-mobile-drawer-handle" />
            <div className="bw-mobile-drawer-header">
              <h3>
                {mobileDrawer === 'cards' &&
                  (view.phase === 'placement'
                    ? `Placement de votre Armée (${effectiveStagedPlacement.length}/27)`
                    : `🃏 Vos Cartes en Main (${view.ownHand.length}/3)`)}
                {mobileDrawer === 'log' && `📜 Historique des Actions (${view.actionLog.length})`}
                {mobileDrawer === 'graveyard' && '⚰️ Cimetière Confidentiel (§4.4)'}
                {mobileDrawer === 'effects' && '📡 Effets Actifs & Cartes Jouées'}
                {mobileDrawer === 'menu' && '📖 Règles & Options de Partie'}
              </h3>
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => setMobileDrawer('none')}
              >
                ✕ Fermer
              </button>
            </div>

            <div className="bw-mobile-drawer-body">
              {mobileDrawer === 'cards' &&
                (view.phase === 'placement' ? (
                  <div>
                    {ownPlacementConfirmed && (
                      <div className="bw-placement-locked-box">
                        <strong>✅ Placement validé et verrouillé (27/27)</strong> — en attente de
                        l’autre joueur…
                      </div>
                    )}
                    <div className="bw-roster-palette">
                      {CHARACTER_TYPES.map((ch) => {
                        const placed = placedCounts[ch];
                        const max = ARMY_COMPOSITION[ch];
                        const remaining = max - placed;
                        return (
                          <button
                            key={ch}
                            type="button"
                            disabled={ownPlacementConfirmed}
                            className={`bw-palette-item ${selectedBrushCharacter === ch ? 'bw-palette-active' : ''} ${remaining === 0 ? 'bw-palette-done' : ''}`}
                            onClick={() => {
                              setSelectedBrushCharacter(ch);
                              setMobileDrawer('none');
                            }}
                          >
                            <span className="bw-palette-symbol">
                              <PieceArtwork character={ch} owner={viewerColor} size="sm" />
                            </span>
                            <span className="bw-palette-name">{CHARACTER_CATALOG[ch].name}</span>
                            <span className="bw-palette-count">
                              {remaining} restant{remaining > 1 ? 's' : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="bw-cards-list">
                    {view.ownHand.length === 0 ? (
                      <p className="bw-muted-small">
                        Aucune carte en main. Compteur pioche : {view.ownKillCounterTowardCard}/3
                      </p>
                    ) : (
                      view.ownHand.map((cardId, idx) => {
                        const dossier = CARD_DOSSIERS[cardId];
                        const isSelectedCard = activeCardInUse === cardId;
                        const isNewlyObtained = `${cardId}-${idx}` === highlightedNewCardKey;
                        return (
                          <div
                            key={`drawer-${cardId}-${idx}`}
                            className={`bw-card-item ${isSelectedCard ? 'bw-card-selected' : ''} ${isNewlyObtained ? 'bw-card-newly-obtained' : ''}`}
                          >
                            <div className="bw-card-top">
                              <span className="bw-card-title bw-card-title-art">
                                <CardArtwork card={cardId} size="sm" framed />
                                <span>{dossier.name}</span>
                                {isNewlyObtained && (
                                  <span className="bw-new-card-badge">NOUVELLE !</span>
                                )}
                              </span>
                              <span className="bw-card-duration">{dossier.durationLabel}</span>
                            </div>
                            <p className="bw-card-desc">{dossier.effectDescription}</p>
                            <div className="bw-card-actions">
                              <button
                                type="button"
                                className="bw-btn bw-btn-primary bw-btn-sm"
                                disabled={!view.turn.canPlayCardNow}
                                onClick={() => {
                                  setMobileDrawer('none');
                                  handleOpenCardConfirm(cardId);
                                }}
                              >
                                {isSelectedCard ? 'Annuler le ciblage' : '🃏 Préparer cette carte'}
                              </button>
                              <button
                                type="button"
                                className="bw-btn bw-btn-ghost bw-btn-sm"
                                onClick={() => {
                                  setMobileDrawer('none');
                                  setConfirmingCard(cardId);
                                }}
                              >
                                ⓘ Fiche
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ))}

              {mobileDrawer === 'log' && (
                <div className="bw-action-log">
                  {view.actionLog.length === 0 ? (
                    <p className="bw-muted-small">Aucun événement enregistré.</p>
                  ) : (
                    [...view.actionLog].reverse().map((entry) => {
                      const evMeta = EVENT_TYPE_META[entry.eventType ?? 'PIECE_MOVED'];
                      const timeStr = new Date(entry.timestampMs).toLocaleTimeString('fr-FR', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      });
                      return (
                        <div key={entry.seq} className={`bw-log-entry ${evMeta.colorClass}`}>
                          <div className="bw-log-entry-head">
                            <span className="bw-log-seq">#{entry.seq}</span>
                            {entry.cardNotification && (
                              <CardArtwork card={entry.cardNotification.card} size="xs" />
                            )}
                            <span className="bw-log-type-badge">
                              {evMeta.icon} {evMeta.label}
                            </span>
                            <span className={`bw-log-actor bw-log-${entry.actor}`}>
                              {entry.actor === 'red' ? '🔴 Rouge' : '⚫ Noir'} • T{entry.turnNumber}
                            </span>
                            <span className="bw-log-time">{timeStr}</span>
                          </div>
                          <div className="bw-log-entry-body">{entry.text}</div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {mobileDrawer === 'graveyard' && (
                <div>
                  <div className="bw-graveyard-section">
                    <h4>Pertes Adverses ({enemyGraveyard.length})</h4>
                    {enemyGraveyard.length === 0 ? (
                      <p className="bw-muted-small">Aucune pièce adverse éliminée.</p>
                    ) : (
                      <div className="bw-graveyard-chips">
                        {enemyGraveyard.map((g) => (
                          <span
                            key={g.pieceId}
                            className={`bw-grave-chip ${g.known ? 'bw-grave-known' : 'bw-grave-anonymous'}`}
                          >
                            <PieceArtwork
                              character={g.known && g.character ? g.character : 'secret'}
                              owner={viewerColor === 'red' ? 'black' : 'red'}
                              size="xs"
                            />{' '}
                            <span>{g.known && g.character ? g.label : 'Pièce éliminée'}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="bw-graveyard-section">
                    <h4>Vos Pertes ({ownGraveyard.length})</h4>
                    {ownGraveyard.length === 0 ? (
                      <p className="bw-muted-small">Aucune perte dans votre armée.</p>
                    ) : (
                      <div className="bw-graveyard-chips">
                        {ownGraveyard.map((g) => {
                          const selectableForRes =
                            activeCardInUse === 'resurrection' &&
                            g.character !== null &&
                            isCardAllowedOnCharacter('resurrection', g.character);
                          return (
                            <button
                              key={g.pieceId}
                              type="button"
                              disabled={!selectableForRes}
                              className={`bw-grave-chip bw-grave-own ${selectedGraveyardPieceId === g.pieceId ? 'bw-grave-selected' : ''}`}
                              onClick={() => {
                                if (selectableForRes) {
                                  setSelectedGraveyardPieceId(g.pieceId);
                                  setMobileDrawer('none');
                                }
                              }}
                            >
                              {g.character && (
                                <PieceArtwork
                                  character={g.character}
                                  owner={viewerColor}
                                  size="xs"
                                />
                              )}{' '}
                              <span>{g.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {mobileDrawer === 'effects' && (
                <div>
                  <ul className="bw-status-list">
                    <li>
                      Brouillard Rouge :{' '}
                      <strong>{view.fogActiveByPlayer.red ? '🌫️ ACTIF' : 'Inactif'}</strong>
                    </li>
                    <li>
                      Brouillard Noir :{' '}
                      <strong>{view.fogActiveByPlayer.black ? '🌫️ ACTIF' : 'Inactif'}</strong>
                    </li>
                    <li>
                      Cases surveillées par vos Guetteurs :{' '}
                      <strong>{view.guetteurReconCoords.length}</strong>
                    </li>
                    <li>
                      Alertes Pièges posés : <strong>{view.totalActiveTrapNotifications}</strong>
                    </li>
                    <li>
                      Cartes en main adverse : <strong>{view.opponentHandCount}/3</strong>
                    </li>
                    {(() => {
                      const ownTraq = view.pieces.find(
                        (p) => p.owner === viewerColor && p.character === 'traqueur',
                      );
                      const ownArb = view.pieces.find(
                        (p) => p.owner === viewerColor && p.character === 'arbaletrier',
                      );
                      return (
                        <>
                          {ownTraq && (
                            <li>
                              Traqueur :{' '}
                              <strong>
                                {ownTraq.traqueurHasActiveMarkVisible
                                  ? ownTraq.traqueurPursuitReadyVisible
                                    ? 'Poursuite +1 PRÊTE (élimination)'
                                    : 'Cible marquée (tour suivant)'
                                  : 'Aucune cible'}
                              </strong>
                            </li>
                          )}
                          {ownArb && (
                            <li>
                              Arbalétrier :{' '}
                              <strong>
                                {ownArb.arbaletrierCooldownTurnsVisible &&
                                ownArb.arbaletrierCooldownTurnsVisible > 0
                                  ? `Recharge (${ownArb.arbaletrierCooldownTurnsVisible} tour(s) perso)`
                                  : 'Tir PRÊT (1 tir / 3 tours)'}
                              </strong>
                            </li>
                          )}
                        </>
                      );
                    })()}
                  </ul>
                  <h4 style={{ marginTop: '1rem' }}>
                    🔔 Dernières Cartes Jouées ({view.cardNotifications.length})
                  </h4>
                  {view.cardNotifications.length === 0 ? (
                    <p className="bw-muted-small">Aucune carte jouée dans cette partie.</p>
                  ) : (
                    <div className="bw-card-history-list">
                      {[...view.cardNotifications].reverse().map((notif) => (
                        <div key={notif.id} className="bw-card-history-item">
                          <div className="bw-card-history-top">
                            <span className="bw-card-title-art">
                              <CardArtwork card={notif.card} size="sm" framed />
                              <strong>{notif.cardName}</strong>
                              <span>
                                — {notif.actor === 'red' ? '🔴 Rouge' : '⚫ Noir'} (Tour #
                                {notif.turnNumber})
                              </span>
                            </span>
                          </div>
                          <p className="bw-muted-small">{notif.consequenceText}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {mobileDrawer === 'menu' && (
                <div className="bw-mobile-menu-actions">
                  <button
                    type="button"
                    className="bw-btn bw-btn-secondary"
                    onClick={() => {
                      setMobileDrawer('none');
                      setShowInGameRulesModal(true);
                    }}
                  >
                    📖 Ouvrir l’Encyclopédie & les Règles
                  </button>
                  <button
                    type="button"
                    className="bw-btn bw-btn-secondary"
                    onClick={() => {
                      setMobileDrawer('none');
                      setShowCardHistoryModal(true);
                    }}
                  >
                    🔔 Historique des Cartes ({view.cardNotifications.length})
                  </button>
                  {view.phase === 'playing' && mode !== 'tutorial' && (
                    <>
                      <button
                        type="button"
                        className="bw-btn bw-btn-secondary"
                        onClick={() => {
                          setMobileDrawer('none');
                          if (mode === 'online' && onOnlineAction) {
                            onOnlineAction.offerDraw();
                          } else {
                            setLocalState(
                              proposeOrAcceptMutualDraw(localState, viewerColor, Date.now()),
                            );
                          }
                        }}
                      >
                        {view.drawOfferFrom && view.drawOfferFrom !== viewerColor
                          ? '🤝 Accepter la proposition de Nul'
                          : '🤝 Proposer un Match Nul'}
                      </button>
                      <button
                        type="button"
                        className="bw-btn bw-btn-danger"
                        onClick={() => {
                          setMobileDrawer('none');
                          setConfirmingResign(true);
                        }}
                      >
                        🏳️ Abandonner la partie
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="bw-btn bw-btn-ghost"
                    onClick={() => {
                      setMobileDrawer('none');
                      onExitToMenu();
                    }}
                  >
                    ← Retourner au Menu Principal
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Touch-Friendly Card Preview & Confirmation Modal (§3.8 & §6) */}
      {confirmingCard && (
        <div className="bw-modal-backdrop" onClick={() => setConfirmingCard(null)}>
          <div className="bw-modal-dialog bw-card-confirm-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="bw-modal-header">
              <h2>🃏 Aperçu & Utilisation — {CARD_DOSSIERS[confirmingCard].name}</h2>
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => setConfirmingCard(null)}
              >
                ✕
              </button>
            </div>
            <div className="bw-modal-body">
              <CardDescriptionPanel
                card={confirmingCard}
                compact
                footer={
                  <div className="bw-modal-footer-btns">
                    {confirmingCard === 'block' ||
                    confirmingCard === 'brouillard' ||
                    confirmingCard === 'double_action' ? (
                      <button
                        type="button"
                        className="bw-btn bw-btn-primary"
                        disabled={!view.turn.canPlayCardNow}
                        onClick={() => dispatchCardPlay({ card: confirmingCard })}
                      >
                        ✅ Confirmer et Activer Immédiatement
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="bw-btn bw-btn-primary"
                        disabled={!view.turn.canPlayCardNow}
                        onClick={() => {
                          const cardToTarget = confirmingCard;
                          setConfirmingCard(null);
                          setActiveCardInUse(cardToTarget);
                          setCardSourcePieceId(null);
                          setEspionageSelectedIds([]);
                          if (cardToTarget === 'resurrection') {
                            setMobileDrawer('graveyard');
                          }
                        }}
                      >
                        Choisir la Cible sur le Plateau
                      </button>
                    )}
                    <button
                      type="button"
                      className="bw-btn bw-btn-ghost"
                      onClick={() => setConfirmingCard(null)}
                    >
                      Fermer
                    </button>
                  </div>
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Resignation Confirmation Modal (§3.10) */}
      {confirmingResign && (
        <div className="bw-modal-backdrop" onClick={() => setConfirmingResign(false)}>
          <div className="bw-modal-dialog bw-modal-compact" onClick={(e) => e.stopPropagation()}>
            <div className="bw-modal-header">
              <h2>🏳️ Confirmer l’Abandon</h2>
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => setConfirmingResign(false)}
              >
                ✕
              </button>
            </div>
            <div className="bw-modal-body">
              <p>
                Êtes-vous sûr de vouloir abandonner cette partie ? Cette action est irréversible et
                accordera immédiatement la victoire à votre adversaire.
              </p>
              <div className="bw-modal-footer-btns">
                <button
                  type="button"
                  className="bw-btn bw-btn-danger"
                  onClick={() => {
                    setConfirmingResign(false);
                    if (mode === 'online' && onOnlineAction) {
                      onOnlineAction.resign();
                    } else {
                      setLocalState(resignMatch(localState, viewerColor, Date.now()));
                    }
                  }}
                >
                  🏳️ Oui, Abandonner
                </button>
                <button
                  type="button"
                  className="bw-btn bw-btn-secondary"
                  onClick={() => setConfirmingResign(false)}
                >
                  Continuer le combat
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Important Action Confirmation Modal (Exit / Mutual Draw) */}
      {pendingImportantConfirm && (
        <div className="bw-modal-backdrop" onClick={() => setPendingImportantConfirm(null)}>
          <div className="bw-modal-dialog bw-modal-compact" onClick={(e) => e.stopPropagation()}>
            <div className="bw-modal-header">
              <h2>
                {pendingImportantConfirm === 'exit'
                  ? '🚪 Quitter la partie ?'
                  : pendingImportantConfirm === 'restart'
                    ? '🔄 Recommencer la partie ?'
                    : view.drawOfferFrom && view.drawOfferFrom !== viewerColor
                      ? '🤝 Accepter le match nul ?'
                      : '🤝 Proposer un match nul ?'}
              </h2>
              <button
                type="button"
                className="bw-btn bw-btn-ghost bw-btn-sm"
                onClick={() => setPendingImportantConfirm(null)}
              >
                ✕
              </button>
            </div>
            <div className="bw-modal-body">
              <p>
                {pendingImportantConfirm === 'exit'
                  ? 'Une partie est actuellement en cours. Voulez-vous vraiment revenir au menu principal ?'
                  : pendingImportantConfirm === 'restart'
                    ? 'Voulez-vous vraiment réinitialiser la partie en cours et repartir à zéro ?'
                    : view.drawOfferFrom && view.drawOfferFrom !== viewerColor
                      ? 'Accepter le match nul mettra immédiatement fin à la partie sur une égalité.'
                      : 'Envoyer une proposition de match nul à votre adversaire ?'}
              </p>
              <div className="bw-modal-footer-btns">
                <button
                  type="button"
                  className="bw-btn bw-btn-primary"
                  onClick={() => {
                    const action = pendingImportantConfirm;
                    setPendingImportantConfirm(null);
                    if (action === 'exit') {
                      onExitToMenu();
                    } else if (action === 'restart') {
                      handleRestartLocalMatch();
                    } else if (mode === 'online' && onOnlineAction) {
                      onOnlineAction.offerDraw();
                    } else {
                      setLocalState(proposeOrAcceptMutualDraw(localState, viewerColor, Date.now()));
                    }
                  }}
                >
                  ✅ Confirmer
                </button>
                <button
                  type="button"
                  className="bw-btn bw-btn-secondary"
                  onClick={() => setPendingImportantConfirm(null)}
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card Notifications History Modal (§2.4 - §2.5) */}
      {showCardHistoryModal && (
        <div className="bw-modal-backdrop" onClick={() => setShowCardHistoryModal(false)}>
          <div className="bw-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="bw-modal-header">
              <h2>🔔 Historique des Cartes Utilisées ({view.cardNotifications.length})</h2>
              <button
                type="button"
                className="bw-btn bw-btn-ghost"
                onClick={() => setShowCardHistoryModal(false)}
              >
                ✕ Fermer
              </button>
            </div>
            <div className="bw-modal-body">
              {view.cardNotifications.length === 0 ? (
                <p className="bw-muted-small">Aucune carte n’a encore été jouée dans cette partie.</p>
              ) : (
                <div className="bw-card-history-list">
                  {[...view.cardNotifications].reverse().map((notif) => (
                    <div
                      key={notif.id}
                      className={`bw-card-history-item ${CARD_CATEGORY_META[notif.category].className}`}
                    >
                      <div className="bw-card-history-top">
                        <span className="bw-card-history-name bw-card-title-art">
                          <CardArtwork card={notif.card} size="md" framed />
                          <strong>{notif.cardName}</strong>
                        </span>
                        <span className="bw-card-history-meta">
                          Joueur {notif.actor === 'red' ? 'Rouge 🔴' : 'Noir ⚫'} • Tour #
                          {notif.turnNumber}
                        </span>
                      </div>
                      <p className="bw-card-history-desc">{notif.shortDescription}</p>
                      <div className="bw-card-history-consequence">
                        <strong>Conséquence :</strong> {notif.consequenceText}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Interactive In-Game Help, Piece Guide & Searchable Rules Modal (§3.5 — preserves live match state) */}
      <InGameHelpModal
        isOpen={showInGameRulesModal}
        viewerColor={viewerColor}
        dismissedContextualCount={dismissedContextualIds.length}
        canResetContextualTips={mode !== 'tutorial'}
        onResetContextualTips={() => {
          resetContextualTips();
          setDismissedContextualIds([]);
        }}
        onClose={() => setShowInGameRulesModal(false)}
      />
    </div>
  );
};
