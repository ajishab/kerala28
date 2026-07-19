import { RANKS } from '@kerala28/engine';
import { useMemo, useState } from 'preact/hooks';
import { RANK_POINTS, TOTAL_POINTS } from '../cards';
import type { Route } from '../router';
import { initialTableState, reduceTable, type TableUiState } from '../tableStore';
import { TUTORIAL_STEPS, type IntroBlock } from '../tutorial';
import { TableView } from './Table';

export interface HowToPlayProps {
  navigate(r: Route): void;
}

const noop = (): void => undefined;

/** The 2×2 table, drawn once for the intro's "who plays" block. You sit at the
 *  bottom with your partner across; the other pair are the opponents. */
function SeatingDiagram() {
  return (
    <div class="intro-seating" data-testid="intro-seating" aria-hidden="true">
      <div class="seat-chip partner">
        <span class="seat-role">Your partner</span>
        Kuriakose
      </div>
      <div class="seat-row">
        <div class="seat-chip foe">
          <span class="seat-role">Opponent</span>
          Thankachen
        </div>
        <div class="seat-chip foe">
          <span class="seat-role">Opponent</span>
          Thankamma
        </div>
      </div>
      <div class="seat-chip you">
        <span class="seat-role">You</span>
        Your seat
      </div>
    </div>
  );
}

function IntroBlockView({ b }: { b: IntroBlock }) {
  switch (b.block) {
    case 'p':
      return <p>{b.text}</p>;
    case 'seating':
      return <SeatingDiagram />;
    case 'glossary':
      return (
        <dl class="intro-glossary">
          {b.items.map((it) => (
            <div key={it.term} class="intro-term">
              <dt>{it.term}</dt>
              <dd>{it.def}</dd>
            </div>
          ))}
        </dl>
      );
    case 'flow':
      return (
        <ol class="intro-flow">
          {b.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      );
  }
}

/** Interactive tutorial (G1): replays the canned ServerMsg script through the
 *  REAL reducer and TableView — zero bespoke rendering, works fully offline,
 *  and doubles as an integration test of the table UI. Skippable at every
 *  step (spec §5). */
export function HowToPlay({ navigate }: HowToPlayProps) {
  const [i, setI] = useState(0);
  const step = TUTORIAL_STEPS[i]!;

  const state: TableUiState | null = useMemo(() => {
    if (step.kind !== 'table') return null;
    let s: TableUiState = { ...initialTableState, epoch: 1, conn: 'open' };
    for (const prior of TUTORIAL_STEPS.slice(0, i + 1)) {
      if (prior.kind === 'table') s = reduceTable(s, { kind: 'msg', epoch: 1, at: 0, msg: prior.msg });
    }
    // Static frames: no cue animations, no live countdown.
    return { ...s, cues: [], turnAnchor: null };
  }, [i, step]);

  return (
    <main class="screen how-screen">
      <header class="how-header">
        <h1>{step.title}</h1>
        <button class="btn ghost" data-testid="tutorial-skip" onClick={() => navigate({ name: 'home' })}>
          Skip
        </button>
      </header>
      {step.kind === 'intro' ? (
        <section class="how-intro" data-testid="tutorial-intro">
          {step.blocks.map((b, k) => (
            <IntroBlockView key={k} b={b} />
          ))}
        </section>
      ) : (
        <p class="how-caption">{step.caption}</p>
      )}
      {step.kind === 'table' && state !== null ? (
        <div class="tutorial-stage" style="pointer-events:none">
          <TableView
            state={state}
            code="LESSON"
            onMove={noop}
            onSendEmote={() => false}
            onEmoteDone={noop}
            onFillBots={noop}
            onLeave={noop}
            onResign={async () => null}
            onTakeOver={noop}
            onCueDone={noop}
            onToastExpire={noop}
            onRematch={noop}
            rematchSameSeats={true}
            onHomeAfterMatch={noop}
            showSavePrompt={false}
            onSaveStats={noop}
            onDismissSave={noop}
            isOnline={() => true}
            soundOn={false}
            onToggleSound={noop}
          />
        </div>
      ) : step.kind === 'ranks' ? (
        <table class="rank-table" data-testid="rank-table">
          <thead>
            <tr>
              <th>Rank (high → low)</th>
              <th>Points</th>
            </tr>
          </thead>
          <tbody>
            {RANKS.map((r) => (
              <tr key={r}>
                <td>{r}</td>
                <td>{RANK_POINTS[r]}</td>
              </tr>
            ))}
            <tr>
              <td>Whole deck</td>
              <td>{TOTAL_POINTS}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      <nav class="how-nav">
        <button class="btn" disabled={i === 0} onClick={() => setI(i - 1)}>
          Back
        </button>
        <span data-testid="tutorial-progress">
          {i + 1} / {TUTORIAL_STEPS.length}
        </span>
        {i + 1 < TUTORIAL_STEPS.length ? (
          <button class="btn primary" data-testid="tutorial-next" onClick={() => setI(i + 1)}>
            Next
          </button>
        ) : (
          <button class="btn primary" onClick={() => navigate({ name: 'home' })}>
            Done
          </button>
        )}
      </nav>
    </main>
  );
}
