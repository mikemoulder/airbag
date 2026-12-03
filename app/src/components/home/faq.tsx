// faq (sections-library.md): the trader's last questions, every answer open, each starting
// with the answer. Every fact here is the program's behaviour (docs/architecture.md). Beside
// them, the check a touch has to pass, copied line for line from programs/airbag/src/pyth.rs.

import { AIRBAG_PROGRAM_ADDRESS } from '@airbag/client';

import { explorerAddress } from '@/lib/links';

// programs/airbag/src/pyth.rs, parse_price_update and check_for_asset (unchanged excerpts)
const CODE = `require_keys_eq!(*owner, PYTH_RECEIVER_ID, AirbagError::PriceNotPyth);
require!(
    data.len() >= MIN_LEN && data[..8] == PRICE_UPDATE_V2_DISCRIMINATOR,
    AirbagError::PriceWrongType
);
match data[VERIFICATION_LEVEL_OFFSET] {
    VERIFICATION_FULL => {}
    VERIFICATION_PARTIAL => return err!(AirbagError::PriceNotFullyVerified),
    _ => return err!(AirbagError::PriceWrongType),
}

require!(self.feed_id == asset.feed_id, AirbagError::PriceWrongFeed);
require!(self.exponent == asset.exponent, AirbagError::PriceWrongExponent);
require!(self.price > 0, AirbagError::PriceNotPositive);
require!(
    self.conf as u128 * 10_000 <= self.price as u128 * max_conf_bps as u128,
    AirbagError::PriceConfidenceTooWide
);`;

const ITEMS = [
  {
    q: 'What counts as a touch?',
    a: 'One Pyth price at or past your level before the deadline. SOL need not stay there.',
  },
  {
    q: 'What if SOL never gets there?',
    a: 'No wins, and each No pays $1 once the deadline passes.',
  },
  {
    q: 'Does Protect change my Phoenix position?',
    a: 'No. It only reads it; the cover is a separate Yes.',
  },
  {
    q: 'Does it run on Solana mainnet?',
    a: 'Not yet: it runs on devnet, and the wallet menu sends you $1,000 of test USDC.',
  },
];

export function Faq() {
  return (
    <section className="section" id="faq" aria-labelledby="faq-h">
      <div className="wrap">
        <div className="grid fill">
          <div className="span-5 split-text faq-intro">
            <h2 id="faq-h">Questions</h2>
            <p className="muted">Each answer is a rule the program enforces.</p>
            <a className="link" href={explorerAddress(AIRBAG_PROGRAM_ADDRESS)} target="_blank" rel="noreferrer">
              See the program
            </a>
            <div
              className="frame frame--lit faq-code"
              role="img"
              aria-label="The price check in the program's pyth.rs: Pyth's receiver owns the account, it is a fully verified price update, for the SOL/USD feed, with a confidence inside the pool's limit"
            >
              <div className="stage stage--fade-br">
                <div className="at-corner to-edge faq-code__piece">
                  <div className="ui ui-panel shot" aria-hidden="true">
                    <div className="ui-head">
                      <span className="ui-dots">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="ui-title">pyth.rs</span>
                      <span className="ui-meta">programs/airbag/src</span>
                    </div>
                    <pre className="shot__code">{CODE}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="faq span-6 start-7">
            {ITEMS.map((it) => (
              <div className="faq__item" key={it.q}>
                <h3>{it.q}</h3>
                <p>{it.a}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
