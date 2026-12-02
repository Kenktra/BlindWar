import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  OFFICIAL_RULESET_CONFIG,
  createMatchState,
  executeAiTurnStep,
  type ServerMatchState,
  type ServerPieceRecord,
} from '../shared/src/index.js';
import { App } from '../client/src/App.js';
import { SettingsScreen } from '../client/src/components/SettingsScreen.js';
import { ThemeProvider } from '../client/src/themes/themeManager.js';
import { GameBoardScreen } from '../client/src/ui/GameBoardScreen.js';

function makePiece(
  id: string,
  owner: 'red' | 'black',
  character: ServerPieceRecord['character'],
  row: number,
  col: number,
  extra?: Partial<ServerPieceRecord>,
): ServerPieceRecord {
  return {
    id,
    owner,
    character,
    promotedFrom: null,
    position: { row, col },
    alive: true,
    progressionDirection: owner === 'red' ? -1 : 1,
    reversalCount: 0,
    kamikazeHitsTaken: 0,
    hasKamikaze: false,
    invincibleTicksRemaining: 0,
    hasProtection: false,
    counterEspionageTicksRemaining: 0,
    espionageRevealedTicksTo: { red: 0, black: 0 },
    tempRevealedTicksTo: { red: 0, black: 0 },
    permanentlyRevealedTo: { red: false, black: false },
    immobilizedTicksRemaining: 0,
    arbaletrierCooldownTurnsRemaining: 0,
    traqueurMarkedTargetId: null,
    ...extra,
  };
}

describe('Non-régression Écran Noir (BLIND-WAR-JOUER.html), Sélecteur Segmenté Fixe (C1/C2) et Taille Constante de l’Échiquier', () => {
  it('1. garantit qu’aucun hook React n’est appelé après le return du rideau de confidentialité dans GameBoardScreen', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/ui/GameBoardScreen.tsx'),
      'utf8',
    );
    const curtainIdx = src.lastIndexOf("if (mode === 'local' && privacyCurtainFor !== null)");
    expect(curtainIdx).toBeGreaterThan(0);

    const afterCurtain = src.slice(curtainIdx);
    expect(afterCurtain).toContain('CONFIDENTIALITÉ MODE LOCAL');
    const hookMatches = afterCurtain.match(/\buse(?:State|Effect|Memo|Callback|Ref|Context|Id)\s*\(/g);
    expect(hookMatches).toBeNull();
  });

  it('2. protège executeAiTurnStep contre tout crash lors d’un enchaînement de Cavalier face à un Colosse révélé par Espionnage sous Brouillard', () => {
    const base = createMatchState('ai-colossus-fog', 'training', OFFICIAL_RULESET_CONFIG);
    const trickyState: ServerMatchState = {
      ...base,
      phase: 'playing',
      pieces: [
        makePiece('r-roi', 'red', 'roi', 8, 4),
        makePiece('b-roi', 'black', 'roi', 0, 4),
        // Black Cavalier in active jump chain at (3, 4), facing Red Colossus at (4, 4) with empty (5, 4)
        makePiece('b-cav', 'black', 'cavalier', 3, 4),
        makePiece('r-col', 'red', 'colosse', 4, 4, {
          // Espionage reveals Colossus to Black even while Red Brouillard is active!
          espionageRevealedTicksTo: { red: 0, black: 2 },
        }),
      ],
      players: {
        red: {
          ...base.players.red,
          placementConfirmed: true,
          fogTicksRemaining: 2,
        },
        black: {
          ...base.players.black,
          placementConfirmed: true,
        },
      },
      turn: {
        ...base.turn,
        activePlayer: 'black',
        pendingCavalierJumpPieceId: 'b-cav',
      },
    };

    // Must NEVER throw; safely stops jump chain and passes turn to Red
    const next = executeAiTurnStep(trickyState, 'hard', 2000);
    expect(next.phase).toBe('playing');
    expect(next.turn.pendingCavalierJumpPieceId).toBeNull();
    expect(next.turn.activePlayer).toBe('red');
  });

  it('3. affiche le sélecteur segmenté fixe Classique | Pixel Art (C1), le menu rapide Jouer (C2) et le toast flottant non déplaçant', () => {
    const appHtml = renderToStaticMarkup(React.createElement(App));
    expect(appHtml).toContain('bw-visual-style-segmented');
    expect(appHtml).toContain('data-style-segment="classic"');
    expect(appHtml).toContain('data-style-segment="pixel_art"');
    expect(appHtml).toContain('bw-quick-play-trigger');
    expect(appHtml).toContain('▶ Jouer ▾');

    const match = createMatchState('ui-test', 'local', OFFICIAL_RULESET_CONFIG);
    const playingMatch: ServerMatchState = {
      ...match,
      phase: 'playing',
      pieces: [
        makePiece('r-roi', 'red', 'roi', 8, 4),
        makePiece('b-roi', 'black', 'roi', 0, 4),
      ],
      players: {
        red: { ...match.players.red, placementConfirmed: true },
        black: { ...match.players.black, placementConfirmed: true },
      },
    };

    const boardHtml = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        {
          preferences: DEFAULT_USER_PREFERENCES,
          children: React.createElement(GameBoardScreen, {
            mode: 'local',
            initialLocalState: playingMatch,
            settings: DEFAULT_USER_PREFERENCES,
            onChangeTheme: () => {},
            onChangeVisualStyle: () => {},
            onMatchConcluded: () => {},
            onExitToMenu: () => {},
          }),
        },
      ),
    );
    expect(boardHtml).toContain('bw-ingame-style-segmented');
    // No empty .bw-subturn-alerts mounted when no sub-turn alert is active
    expect(boardHtml).not.toContain('bw-subturn-alerts');

    const settingsHtml = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        {
          preferences: DEFAULT_USER_PREFERENCES,
          children: React.createElement(SettingsScreen, {
            preferences: DEFAULT_USER_PREFERENCES,
            userProfile: null,
            onUpdatePreferences: () => {},
            onResetAll: () => {},
            onGoToProfile: () => {},
            onGoToAuth: () => {},
          }),
        },
      ),
    );
    expect(settingsHtml).toContain('data-visual-style-option="classic"');
    expect(settingsHtml).toContain('data-visual-style-option="pixel_art"');
  });

  it('4. verrouille la taille constante de l’échiquier (aucun rétrécissement au tour adverse, dynamicBoardScale=false par défaut)', () => {
    expect(DEFAULT_USER_PREFERENCES.dynamicBoardScale).toBe(false);

    const css = fs.readFileSync(path.resolve(process.cwd(), 'client/src/styles.css'), 'utf8');
    expect(css).not.toContain('--bw-turn-scale: 0.964');
    expect(css).not.toContain('--bw-turn-scale: 1.022');
    expect(css).not.toContain(':has(.bw-subturn-alerts)');
    expect(css).toContain('.bw-settings-floating-toast');
  });

  it('5. vérifie que le fichier autonome BLIND-WAR-JOUER.html ne contient aucune dépendance externe /assets/ ni import("./phaser-*")', () => {
    const htmlPath = path.resolve(process.cwd(), 'BLIND-WAR-JOUER.html');
    expect(fs.existsSync(htmlPath)).toBe(true);
    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html.length).toBeGreaterThan(500_000);
    expect(html).not.toContain('/assets/');
    expect(html).not.toMatch(/import\(\s*["']\.\/phaser-/);
    expect(html).toContain('bw-visual-style-segmented');
    expect(html).toContain('bw-quick-play-trigger');
  });
});
