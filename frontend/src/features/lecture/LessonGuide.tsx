import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { CircleHelp, X } from 'lucide-react';
import { LESSONS } from './lessons';
import { LESSON_GUIDES } from './lessonGuides';
import './lesson-guide.css';

export const guidePreferenceKey = (path: string) => `rsa-lab-guide.v1:${path}`;
function savedChoice(path: string) {
  try {
    return localStorage.getItem(guidePreferenceKey(path));
  } catch {
    return null;
  }
}
// asked once: should guides open by themselves? null means not asked yet
type AutoGuide = 'yes' | 'no';
export const AUTO_GUIDE_KEY = 'rsa-lab-guide.v1:auto';
// keeps the answer when browser storage is blocked
let answer: AutoGuide | null = null;
function autoGuide(): AutoGuide | null {
  try {
    const saved = localStorage.getItem(AUTO_GUIDE_KEY);
    if (saved === 'yes' || saved === 'no') return saved;
  } catch {
    /* use the answer from this visit */
  }
  return answer;
}
function saveAutoGuide(value: AutoGuide) {
  answer = value;
  try {
    localStorage.setItem(AUTO_GUIDE_KEY, value);
  } catch {
    /* kept for this visit only */
  }
}
function visibleTarget(selector: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(selector)].find(
    (element) =>
      element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
  );
}
type Spot = { left: number; top: number; width: number; height: number };
type Placement = {
  spot: Spot | null;
  left: number;
  top: number;
  direction: 'above' | 'below' | 'left' | 'right';
  maxHeight: number;
};

export function LessonGuide({ path, slot }: { path: string; slot: HTMLElement | null }) {
  const content = LESSON_GUIDES[path];
  if (!content) return null;
  return <Guide path={path} content={content} slot={slot} />;
}
function Guide({
  path,
  content,
  slot,
}: {
  path: string;
  content: (typeof LESSON_GUIDES)[string];
  slot: HTMLElement | null;
}) {
  const lesson = LESSONS.find((item) => item.path === path)!;
  const [stage, setStage] = useState<'ask' | 'intro' | number | null>(() => {
    const auto = autoGuide();
    if (auto === null) return 'ask';
    return auto === 'yes' && savedChoice(path) !== 'hidden' ? 'intro' : null;
  });
  const [auto, setAuto] = useState(autoGuide);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [tried, setTried] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const help = useRef<HTMLButtonElement>(null);
  const scrollBeforeTour = useRef<number | null>(null);
  const target = useRef<HTMLElement | undefined>(undefined);
  const step = typeof stage === 'number' ? content.steps[stage] : null;
  const open = stage !== null;
  const asking = stage === 'ask';

  function close() {
    try {
      // closing the question without an answer means no, so it is not asked again
      if (stage === 'ask') saveAutoGuide(auto ?? 'no');
      else localStorage.setItem(guidePreferenceKey(path), 'hidden');
    } catch {
      /* The guide still works without browser storage. */
    }
    dialog.current?.close();
    setStage(null);
    if (scrollBeforeTour.current !== null) {
      window.scrollTo({ top: scrollBeforeTour.current, behavior: 'instant' });
      scrollBeforeTour.current = null;
    }
    help.current?.focus({ preventScroll: true });
  }
  function answerQuestion() {
    if (auto === 'yes') {
      saveAutoGuide('yes');
      move('intro');
    } else close();
  }
  function move(nextStage: 'intro' | number) {
    if (stage === 'intro' && typeof nextStage === 'number')
      scrollBeforeTour.current = window.scrollY;
    setPlacement(null);
    setTried(false);
    setStage(nextStage);
  }
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) element.showModal();
    return () => {
      element?.close();
    };
  }, [open]);
  useEffect(() => {
    if (stage === null) return;
    title.current?.focus({ preventScroll: true });
    if (!step) return;
    const element = visibleTarget(step.target);
    target.current = element;
    if (element) {
      // Keep the real control above the callout, also on small screens.
      window.scrollBy({ top: element.getBoundingClientRect().top - 100, behavior: 'instant' });
    }
    let frame = 0;
    const measure = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const panel = card.current;
      if (!panel) return;
      const bounds = visibleTarget(step.target)?.getBoundingClientRect();
      const spot = bounds
        ? {
            left: Math.max(8, bounds.left - 6),
            top: Math.max(8, bounds.top - 6),
            width: Math.max(
              0,
              Math.min(width - 8, bounds.right + 6) - Math.max(8, bounds.left - 6),
            ),
            height: Math.max(
              0,
              Math.min(height - 8, bounds.bottom + 6) - Math.max(8, bounds.top - 6),
            ),
          }
        : null;
      const panelHeight = panel.scrollHeight + 4;
      const panelWidth = panel.getBoundingClientRect().width;
      const gap = 18,
        edge = 12;
      let left = (width - panelWidth) / 2;
      let top = edge;
      let maxHeight = height - edge * 2;
      let direction: Placement['direction'] = 'below';
      if (spot) {
        // Prefer a side when it fits; otherwise reserve a separate vertical area.
        // The callout may scroll internally, but must never cover its own target.
        if (width - spot.left - spot.width - gap - edge >= panelWidth) {
          direction = 'right';
          left = spot.left + spot.width + gap;
          top = spot.top + spot.height / 2 - Math.min(panelHeight, maxHeight) / 2;
        } else if (spot.left - gap - edge >= panelWidth) {
          direction = 'left';
          left = spot.left - panelWidth - gap;
          top = spot.top + spot.height / 2 - Math.min(panelHeight, maxHeight) / 2;
        } else {
          const below = height - edge - spot.top - spot.height - gap;
          const above = spot.top - edge - gap;
          left = Math.max(edge, Math.min(width - panelWidth - edge, spot.left));
          if (below >= panelHeight || below >= above) {
            direction = 'below';
            maxHeight = Math.max(1, below);
            top = spot.top + spot.height + gap;
          } else {
            direction = 'above';
            maxHeight = Math.max(1, above);
            top = spot.top - gap - Math.min(panelHeight, maxHeight);
          }
        }
      }
      const usedHeight = Math.min(panelHeight, maxHeight);
      setPlacement({
        spot,
        direction,
        maxHeight,
        left,
        top: Math.max(edge, Math.min(height - usedHeight - edge, top)),
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    if (element) observer.observe(element);
    if (card.current) observer.observe(card.current);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [stage, step]);

  const spot = placement?.spot;
  return (
    <>
      {slot &&
        createPortal(
          <button
            ref={help}
            type="button"
            className="lesson-guide-trigger"
            onClick={() => {
              // the question may have been answered on another lesson or tab
              setAuto(autoGuide());
              move('intro');
            }}
          >
            <CircleHelp size={16} aria-hidden="true" /> <span>Page guide</span>
          </button>,
          slot,
        )}
      <dialog
        ref={dialog}
        className={`lesson-guide ${step ? 'tour' : 'intro'}`}
        aria-labelledby="lesson-guide-title"
        aria-describedby="lesson-guide-description"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        {step && spot ? (
          <div aria-hidden="true" className="guide-shade">
            <div style={{ left: 0, top: 0, width: '100%', height: spot.top }} />
            <div style={{ left: 0, top: spot.top, width: spot.left, height: spot.height }} />
            <div
              style={{ left: spot.left + spot.width, top: spot.top, right: 0, height: spot.height }}
            />
            <div style={{ left: 0, top: spot.top + spot.height, width: '100%', bottom: 0 }} />
            <span className="guide-spot" data-target={step.target} style={spot} />
          </div>
        ) : (
          <div aria-hidden="true" className="guide-full-shade" />
        )}
        <section
          ref={card}
          className={`guide-card${step && spot ? ' pointing' : ''}${placement ? ` ${placement.direction}` : ''}`}
          style={
            step && placement
              ? { left: placement.left, top: placement.top, maxHeight: placement.maxHeight }
              : undefined
          }
        >
          <button
            type="button"
            className="guide-close"
            aria-label="Close page guide"
            onClick={close}
          >
            <X size={20} aria-hidden="true" />
          </button>
          <p className="guide-eyebrow">
            {step
              ? `QUICK TOUR · ${Number(stage) + 1} / ${content.steps.length}`
              : asking
                ? 'WELCOME'
                : 'BEFORE YOU BEGIN'}
          </p>
          <h2 ref={title} id="lesson-guide-title" tabIndex={-1}>
            {asking ? 'Do you want to see page guides?' : (step?.title ?? lesson.title)}
          </h2>
          <p id="lesson-guide-description">
            {asking
              ? 'A guide explains a page the first time you open it. You can always open one yourself with “Page guide” at the top.'
              : (step?.text ?? content.purpose)}
          </p>
          {asking && (
            <fieldset className="guide-question">
              <legend className="visually">Show page guides?</legend>
              {(['yes', 'no'] as const).map((value) => (
                <label key={value} className="guide-remember">
                  <input
                    type="radio"
                    name="auto-guide"
                    checked={auto === value}
                    onChange={() => setAuto(value)}
                  />{' '}
                  {value === 'yes' ? 'Yes, show me the guides' : 'No, don’t show them'}
                </label>
              ))}
            </fieldset>
          )}
          {!step && !asking && (
            <div className="guide-takeaway">
              <strong>What you will learn</strong>
              <p>{content.takeaway}</p>
            </div>
          )}
          {step && !spot && placement && (
            <p className="note">
              This control is not shown in your current view. You can explore it after the tour.
            </p>
          )}
          {step?.tryNext && spot && (
            <div className="guide-try">
              <button
                type="button"
                disabled={tried || target.current?.getAttribute('aria-disabled') === 'true'}
                onClick={() => {
                  const control = visibleTarget('[data-guide="next"]');
                  if (control?.getAttribute('aria-disabled') !== 'true') {
                    control?.click();
                    setTried(true);
                  }
                }}
              >
                {tried ? 'Step advanced ✓' : 'Try the highlighted Next step'}
              </button>
              <small>You are using the real lesson. This is optional.</small>
            </div>
          )}
          {!step && !asking && (
            <label className="guide-remember">
              <input
                type="checkbox"
                checked={auto === 'yes'}
                onChange={(event) => {
                  const value = event.target.checked ? 'yes' : 'no';
                  setAuto(value);
                  saveAutoGuide(value);
                }}
              />{' '}
              Show guides automatically on new pages
            </label>
          )}
          <div className="guide-actions">
            {!asking && (
              <button type="button" className="quiet" onClick={close}>
                {step ? 'End tour' : 'Skip for now'}
              </button>
            )}
            {typeof stage === 'number' && stage > 0 && (
              <button type="button" onClick={() => move(stage - 1)}>
                Back
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={asking && auto === null}
              onClick={() => {
                if (asking) answerQuestion();
                else if (stage === 'intro') move(0);
                else if (typeof stage === 'number' && stage < content.steps.length - 1)
                  move(stage + 1);
                else close();
              }}
            >
              {asking
                ? 'Continue'
                : !step
                  ? 'Show me how to use this page →'
                  : stage === content.steps.length - 1
                    ? 'Finish & explore'
                    : 'Next →'}
            </button>
          </div>
          {!asking && (
            <p className="guide-footnote">
              {step
                ? 'The tour moves only when you choose. Press Esc to leave.'
                : 'No account needed. You can reopen this with Page guide.'}
            </p>
          )}
        </section>
      </dialog>
    </>
  );
}
