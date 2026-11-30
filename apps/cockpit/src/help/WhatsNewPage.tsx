/**
 * ------------------------------------------------------------------
 *  Title    |  What is new: the page's rows
 *  Ref      |  H5a (spec H5a) · help/whatsNew.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The body of a release page in the guide: each feature
 *           |  in a line, and a Show me that closes the guide and
 *           |  starts that feature's tour on the real screen.
 *  How      |  Drawn from the release data, in the order and under the
 *           |  headings the guide page's text has, so a section link
 *           |  still lands. A feature whose tour is not there has no
 *           |  button (a test keeps that from happening).
 *  Note     |  QU1: a row is a name, one line and one quiet button.
 *           |  Nothing is counted or marked.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { slugOf } from './articles';
import { useHelp } from './store';
import { TOURS } from './tours';
import type { Release } from './whatsNew';

export function WhatsNewPage({ release }: { release: Release }) {
  const startTour = useHelp((s) => s.startTour);
  const setHelp = useUi((s) => s.setHelp);
  return (
    <div className="news">
      <p className="news__lead">{release.lead}</p>
      {release.groups.map((g) => (
        <section key={g.title} className="news__group">
          <h3 id={slugOf(g.title)} className="news__h">
            {g.title}
          </h3>
          <ul className="news__list">
            {g.features.map((f) => (
              <li key={f.id} className="news__row">
                <span className="news__text">
                  <span className="news__name">{f.title}</span>
                  <span className="news__line mute">{f.line}</span>
                </span>
                {TOURS[f.tour] ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="quiet"
                    aria-label={`Show me ${f.title}`}
                    onClick={() => {
                      setHelp(false);
                      startTour(f.tour);
                    }}
                  >
                    <Icon name="play" size={11} />
                    Show me
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
