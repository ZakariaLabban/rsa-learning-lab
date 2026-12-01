import { LessonArticle, withPowers } from './parts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CrtCards } from './CrtPage';
import { EeaTable } from './EuclidPages';
import { practiceSet, type Level, type PracticeQuestion, type Solution } from './practice';
import { readPractice, writePractice } from './practiceSaved';
import { useAuth } from '../../auth/AuthProvider';
import { localClearRevision } from '../../auth/localDataKey';
import { Collapse, fmt, HandMethod, Idea, SlideRef, LessonHeader } from './parts';

function SolutionView({ solution }: { solution: Solution }) {
  switch (solution.type) {
    case 'gcd':
      return (
        <div
          className="table-wrap"
          tabIndex={0}
          role="group"
          aria-label="Table, scrolls sideways on narrow screens"
        >
          <table className="grid">
            <thead>
              <tr>
                <th scope="col">Division: dividend = quotient × divisor + remainder</th>
              </tr>
            </thead>
            <tbody>
              {solution.rows.map((row, index) => (
                <tr key={index}>
                  <td className="eq">
                    {fmt(row.dividend)} = {fmt(row.quotient)} × {fmt(row.divisor)} +{' '}
                    {fmt(row.remainder)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'eea':
      return <EeaTable run={solution.run} shown={solution.run.rows.length} />;
    case 'power':
      return <HandMethod run={solution.run} />;
    case 'crt':
      return (
        <CrtCards
          crt={solution.run}
          shown={solution.run.rows.length + 3}
          from="The residues are given in the question."
        />
      );
    case 'text':
      return (
        <ul className="lines plain">
          {solution.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      );
  }
}

function Question({
  question,
  index,
  onResult,
  focus,
  hidden,
}: {
  hidden: boolean;
  question: PracticeQuestion;
  index: number;
  onResult: (id: string, correct: boolean) => void;
  focus: boolean;
}) {
  const box = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focus) box.current?.scrollIntoView({ block: 'start' });
  }, [focus]);
  const [value, setValue] = useState('');
  const [verdict, setVerdict] = useState<'none' | 'right' | 'wrong' | 'invalid'>('none');
  function check() {
    if (!/^\d+$/.test(value.trim())) {
      setVerdict('invalid');
      return;
    }
    const right = BigInt(value.trim()) === question.answer;
    setVerdict(right ? 'right' : 'wrong');
    onResult(question.id, right);
  }
  return (
    <li className="question" ref={box} hidden={hidden}>
      <h3>
        {index + 1}. {question.title}
      </h3>
      <p className="prompt">{withPowers(question.prompt)}</p>
      <form
        className="answer-row"
        onSubmit={(event) => {
          event.preventDefault();
          check();
        }}
      >
        <label htmlFor={`answer-${question.id}`}>Your answer</label>
        <input
          id={`answer-${question.id}`}
          value={value}
          inputMode="numeric"
          autoComplete="off"
          onChange={(event) => {
            setValue(event.target.value);
            setVerdict('none');
          }}
        />
        <button type="submit" className="primary">
          Check
        </button>
      </form>
      <p className={`verdict ${verdict}`} role="status">
        {verdict === 'right' && `✓ Correct: ${fmt(question.answer)}.`}
        {verdict === 'wrong' && '✗ Not quite. Open the hint, or show the steps.'}
        {verdict === 'invalid' && 'Type a whole number.'}
      </p>
      <Collapse title="Hint">
        <p>{withPowers(question.hint)}</p>
      </Collapse>
      <Collapse title="Show the steps and the answer">
        <SolutionView solution={question.solution} />
        <p className="result">
          Answer: <strong className="val">{fmt(question.answer)}</strong>
        </p>
      </Collapse>
    </li>
  );
}

export function PracticePage() {
  const [params] = useSearchParams();
  const focusKind = params.get('q');
  const { accountId } = useAuth();
  // what was saved last time in this profile, read once
  const [saved] = useState(() => readPractice(accountId));
  const [level, setLevel] = useState<Level>(saved?.level ?? 'lecture');
  const [seed, setSeed] = useState(saved?.seed ?? 1);
  const [results, setResults] = useState<Record<string, boolean>>(saved?.results ?? {});
  const questions = useMemo(() => practiceSet(seed, level), [seed, level]);
  const correct = questions.filter((q) => results[q.id]).length;
  // a link from a lesson opens that topic's question, otherwise the one you were on
  const [current, setCurrent] = useState(() => {
    const linked = questions.findIndex((q) => q.kind === focusKind);
    if (linked >= 0) return linked;
    return Math.min(saved?.current ?? 0, questions.length - 1);
  });
  const [revision] = useState(() => localClearRevision(accountId));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    // nothing is written just for opening the page, or after another tab cleared the data
    if (!touched || localClearRevision(accountId) !== revision) return;
    // only the answers of the questions on screen are kept
    const kept = Object.fromEntries(
      questions.filter((q) => q.id in results).map((q) => [q.id, results[q.id]]),
    );
    writePractice(accountId, { level, seed, results: kept, current });
  }, [accountId, level, seed, results, current, questions, touched, revision]);
  return (
    <LessonArticle>
      <LessonHeader title="Practice with the lecture’s numbers" />
      <Idea>
        Try each question on paper first, then type your answer. If you are stuck, open the hint, or
        show the steps to see the same table you would draw in the exam.
      </Idea>
      <SlideRef>Every question matches a page of this course.</SlideRef>
      <div className="practice-bar">
        <div className="field">
          <label htmlFor="level">Numbers</label>
          <select
            id="level"
            value={level}
            onChange={(event) => {
              setTouched(true);
              setLevel(event.target.value as Level);
            }}
          >
            <option value="lecture">The lecture’s examples (17, 11, 7 …)</option>
            <option value="random">Random numbers: easy</option>
            <option value="hard">Random numbers: challenging</option>
          </select>
        </div>
        {level !== 'lecture' && (
          <button
            type="button"
            onClick={() => {
              setTouched(true);
              setSeed((value) => (value + 1 + Math.floor(Math.random() * 1000)) % 4294967295);
            }}
          >
            New quiz
          </button>
        )}
        <span className="counter">
          {correct} of {questions.length} correct
        </span>
      </div>
      <nav aria-label="Questions">
        <ol className="question-picker">
          {questions.map((question, index) => (
            <li key={question.id}>
              <button
                type="button"
                aria-current={index === current}
                aria-label={`${index + 1} ${question.title}${results[question.id] ? ', correct' : ''}`}
                onClick={() => {
                  setTouched(true);
                  setCurrent(index);
                }}
              >
                <span className="n">{index + 1}</span> {question.title}
                {results[question.id] && (
                  <span className="done" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <h2 className="visually">Questions</h2>
      <ol className="questions">
        {questions.map((question, index) => (
          <Question
            key={question.id}
            question={question}
            index={index}
            focus={question.kind === focusKind}
            hidden={index !== current}
            onResult={(id, right) => {
              setTouched(true);
              setResults((old) => ({ ...old, [id]: right }));
            }}
          />
        ))}
      </ol>
      <div className="question-steps">
        <button
          type="button"
          disabled={current === 0}
          onClick={() => {
            setTouched(true);
            setCurrent((index) => index - 1);
          }}
        >
          ← Previous question
        </button>
        <button
          type="button"
          disabled={current >= questions.length - 1}
          onClick={() => {
            setTouched(true);
            setCurrent((index) => index + 1);
          }}
        >
          Next question →
        </button>
      </div>
    </LessonArticle>
  );
}
