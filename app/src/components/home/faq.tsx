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

// A small Rust highlighter for the excerpt: macros, keywords, constants, paths and numbers.
const TOKEN = /([A-Za-z_][A-Za-z0-9_]*!)|\b(match|return|as|self|let|if)\b|\b([A-Z][A-Z0-9_]{2,})\b|\b(AirbagError|u128)\b|\b(\d[\d_]*)\b|(=>|>=|<=|==|&&|\.\.)/g;
const KIND = ['mac', 'kw', 'const', 'ty', 'num', 'op'] as const;

function highlight(line: string) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const k = KIND[m.slice(1).findIndex((g) => g !== undefined)];
    out.push(
      <span className={`tok-${k}`} key={m.index}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

const ITEMS = [
  {
    q: 'What does "reach" mean exactly?',
    a: 'One Pyth price at or past your level before the deadline is enough. SOL does not have to stay there.',
  },
  {
    q: 'What if SOL never gets there?',
    a: 'Then No wins, and each No share pays $1 a couple of minutes after the deadline.',
  },
  {
    q: 'Does Protect touch my Phoenix trade?',
    a: 'No. Airbag only reads your position. The cover is a separate bet that pays if SOL hits your liquidation price.',
  },
  {
    q: 'Is this real money?',
    a: 'Not yet. It runs on Solana devnet with test USDC, and the wallet menu gives you $1,000 of it for free.',
  },
];

export function Faq() {
  return (
    <section className="section" id="faq" aria-labelledby="faq-h">
      <div className="wrap">
        <div className="grid fill">
          <div className="span-5 split-text faq-intro">
            <h2 id="faq-h">Questions</h2>
            <p className="muted">Every answer here is a rule the program enforces.</p>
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
                  <div className="ui ui-panel ed" aria-hidden="true">
                    <div className="ed__tabs">
                      <span className="ed__tab">
                        <span className="ic-tile ic-tile--24 ic-tile--flat">
                          <img className="ic" src="/assets/icons/rust.svg" alt="" width={14} height={14} />
                        </span>
                        pyth.rs
                      </span>
                      <span className="ed__path">programs/airbag/src</span>
                    </div>
                    <pre className="ed__code">
                      {CODE.split('\n').map((line, i) => (
                        <span className="ed__ln" key={i}>
                          <span className="ed__no">{i + 1}</span>
                          <span>{highlight(line)}</span>
                        </span>
                      ))}
                    </pre>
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
