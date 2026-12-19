import { formatTZS } from '../format.js';

// Colours for the pots in the share bar. The General fund always takes the first.
const COLOURS = ['#14306b', '#2a7fba', '#17724a', '#c07a00', '#7b4fb0', '#b0457a', '#3c8d8d', '#8a6d3b'];

// One bar split into each pot's share of the money held. A pot in the red has no share to show,
// so it is listed under the bar with what it is short.
export default function BalanceChart({ general, pots }) {
  const all = [general, ...pots];
  const positive = all.filter((p) => p.balance > 0);
  const negative = all.filter((p) => p.balance < 0);
  const held = positive.reduce((sum, p) => sum + p.balance, 0);
  const colourOf = (p) => COLOURS[all.indexOf(p) % COLOURS.length];

  return (
    <div className="share">
      {held > 0 ? (
        <>
          <div
            className="share-bar"
            role="img"
            aria-label={positive.map((p) => `${p.name} ${Math.round((p.balance / held) * 100)}%`).join(', ')}
          >
            {positive.map((p) => (
              <span key={p.id} style={{ width: `${(p.balance / held) * 100}%`, background: colourOf(p) }} />
            ))}
          </div>
          <ul className="share-legend">
            {positive.map((p) => (
              <li key={p.id}>
                <i style={{ background: colourOf(p) }} aria-hidden="true" />
                <span className="share-name">{p.name}</span>
                <span className="share-value">
                  {formatTZS(p.balance)} · {Math.round((p.balance / held) * 100)}%
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="hint">No pot holds money right now.</p>
      )}
      {negative.length > 0 && (
        <ul className="share-legend share-short">
          {negative.map((p) => (
            <li key={p.id}>
              <i aria-hidden="true" />
              <span className="share-name">{p.name}</span>
              <span className="share-value">short {formatTZS(-p.balance)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
