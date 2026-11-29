import { LessonArticle, withPowers } from './parts';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { parseWhole, power, type PowerResult } from './model';
import {
  Field,
  fmt,
  HandMethod,
  handSteps,
  Idea,
  InputForm,
  Num,
  Pow,
  SlideRef,
  StepControls,
  UsedFor,
  useSteps,
  Words,
  TabList,
  TabPanel,
  LessonHeader,
  Procedure,
} from './parts';

// table 9.3 from the slides, one column per bit
export function LectureTable({ run, shown }: { run: PowerResult; shown: number }) {
  const rows: { name: string; cell: (index: number) => string }[] = [
    { name: 'i', cell: (index) => String(run.steps[index].i) },
    { name: 'bᵢ', cell: (index) => String(run.steps[index].bit) },
    { name: 'c', cell: (index) => fmt(run.steps[index].c) },
    { name: 'f', cell: (index) => fmt(run.steps[index].f) },
  ];
  return (
    <div
      className="table-wrap"
      tabIndex={0}
      role="group"
      aria-label="Table, scrolls sideways on narrow screens"
    >
      <table className="grid horizontal" aria-label="Exponentiation table">
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              {run.steps.map((step, index) => (
                <td
                  key={step.i}
                  className={index === shown - 1 ? 'current' : index >= shown ? 'ghost' : ''}
                >
                  {index < shown ? row.cell(index) : '·'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LectureExplain({ run, shown }: { run: PowerResult; shown: number }) {
  const step = run.steps[shown - 1],
    previousC = shown > 1 ? run.steps[shown - 2].c : 0n;
  const a = fmt(run.base),
    n = fmt(run.n);
  return (
    <div className="explain" aria-live="polite">
      <p>
        <b>
          i = {step.i}: the bit bᵢ is {step.bit}.
        </b>
      </p>
      <ul className="lines plain">
        <li>
          c = 2 × {fmt(previousC)} = {fmt(2n * previousC)}
          {step.bit ? `, plus 1 because the bit is 1 → c = ${fmt(step.c)}` : ''}
        </li>
        <li>
          f = f × f mod n = {fmt(step.before)} × {fmt(step.before)} mod {n} = {fmt(step.squareRaw)}{' '}
          mod {n} = <b>{fmt(step.squared)}</b>
        </li>
        {step.multiplyRaw !== null ? (
          <li>
            The bit is 1, so also f = f × a mod n = {fmt(step.squared)} × {a} mod {n} ={' '}
            {fmt(step.multiplyRaw)} mod {n} = <b>{fmt(step.f)}</b>
          </li>
        ) : (
          <li>The bit is 0, so we do not multiply by a. f stays {fmt(step.f)}.</li>
        )}
      </ul>
    </div>
  );
}

function LectureSteps({ run }: { run: PowerResult }) {
  const steps = useSteps(run.steps.length);
  const step = run.steps[steps.shown - 1];
  const active = [
    ...(steps.shown === 1 ? [1] : []),
    2,
    3,
    4,
    5,
    ...(step.bit ? [6, 7] : []),
    ...(steps.done ? [8] : []),
  ];
  return (
    <>
      <p className="lead small">
        <b>Left to right,</b> as in the course table: start with f = 1 and read the bits of b from
        the left. Square at every bit, and also multiply by a when the bit is 1.
      </p>
      <Procedure
        id="Algorithm 1.3"
        name="EXPONENTIATION(a, b, n)"
        input="a, the bits bₖ … b₀ of b, and n"
        output={withPowers('a^b mod n')}
        active={active}
        lines={[
          { text: 'c = 0 ; f = 1' },
          { text: 'for i = k downto 0 do' },
          { text: 'c = 2 × c', depth: 1 },
          { text: 'f = (f × f) mod n', depth: 1 },
          { text: 'if bᵢ = 1 then', depth: 1 },
          { text: 'c = c + 1', depth: 2 },
          { text: 'f = (f × a) mod n', depth: 2 },
          { text: 'return f' },
        ]}
      />
      <StepControls steps={steps} label="Column" />
      <LectureTable run={run} shown={steps.shown} />
      <LectureExplain run={run} shown={steps.shown} />
      {steps.done && (
        <p className="result">
          <Pow base={fmt(run.a)} exp={fmt(run.exponent)} /> mod {fmt(run.n)} ={' '}
          <strong className="val">{fmt(run.result)}</strong>, and c ={' '}
          {fmt(run.steps[run.steps.length - 1].c)} is the exponent.
        </p>
      )}
    </>
  );
}

function HandSteps({ run }: { run: PowerResult }) {
  const total = handSteps(run);
  const steps = useSteps(total);
  return (
    <>
      <p className="lead small">
        <b>Right to left,</b> as you would do it on paper: write the powers a¹, a², a⁴, a⁸ … each
        reduced mod n, then multiply the ones that make up the exponent.
      </p>
      <StepControls steps={steps} />
      <HandMethod run={run} shown={steps.shown} />
    </>
  );
}

export function PowerPage() {
  const [params] = useSearchParams();
  const start = {
    a: params.get('a') ?? '88',
    b: params.get('b') ?? '7',
    n: params.get('n') ?? '187',
  };
  const compute = (a: string, b: string, n: string) =>
    power(parseWhole(a, 'a'), parseWhole(b, 'the exponent', 1n), parseWhole(n, 'n', 2n));
  const [aText, setA] = useState(start.a),
    [bText, setB] = useState(start.b),
    [nText, setN] = useState(start.n),
    [error, setError] = useState(() => {
      try {
        compute(start.a, start.b, start.n);
        return '';
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
    }),
    [view, setView] = useState<'hand' | 'table'>('hand'),
    [run, setRun] = useState<PowerResult | null>(() => {
      try {
        return compute(start.a, start.b, start.n);
      } catch {
        return null;
      }
    });
  const calculate = (a = aText, b = bText, n = nText) => {
    try {
      setRun(compute(a, b, n));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <LessonArticle>
      <LessonHeader title="Powers mod n" />
      <Idea>
        To compute <Num>{withPowers('a^b mod n')}</Num> you never need the giant number{' '}
        {withPowers('a^b')}. Square, reduce mod n, square again, and multiply together only the
        squares you need. The numbers stay small the whole time.
      </Idea>
      <UsedFor>
        {withPowers('Locking is C = M^e mod n and unlocking is M = C^d mod n.')} With real keys d
        has hundreds of digits, so this is the only way it can be done.
      </UsedFor>
      <SlideRef>ch09 “Exponentiation” and “Exponentiation: Example” (Table 9.3).</SlideRef>
      <Words terms={['mod', 'exponent']} />
      <InputForm
        summary={
          run ? (
            <>
              <b>{String(run.a)}</b>
              <sup>{String(run.exponent)}</sup> mod <b>{String(run.n)}</b>
            </>
          ) : (
            'no numbers yet'
          )
        }
        startOpen={!run}
        onSubmit={() => calculate()}
        onExample={() => {
          setA('88');
          setB('7');
          setN('187');
          calculate('88', '7', '187');
        }}
        error={error}
      >
        <Field id="pow-a" label="a (base)" value={aText} onChange={setA} />
        <Field id="pow-b" label="b (exponent)" value={bText} onChange={setB} />
        <Field id="pow-n" label="n (modulus)" value={nText} onChange={setN} />
      </InputForm>
      {run && (
        <>
          <p>
            This is one method, <b>square and multiply</b>, worked in two orders. Both give the same
            answer, but they read the bits of b from opposite ends, so the numbers along the way
            differ.
          </p>
          <TabList
            id="power"
            label="Order of the calculation"
            items={[
              { id: 'hand', label: 'Right to left (by hand)' },
              { id: 'table', label: 'Left to right (exponentiation algorithm)' },
            ]}
            value={view}
            onChange={setView}
          />
          <TabPanel id="power" value={view}>
            {view === 'hand' ? (
              <HandSteps key={`h-${run.a}-${run.exponent}-${run.n}`} run={run} />
            ) : (
              <LectureSteps key={`t-${run.a}-${run.exponent}-${run.n}`} run={run} />
            )}
          </TabPanel>
        </>
      )}
    </LessonArticle>
  );
}
