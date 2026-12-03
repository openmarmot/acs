import { conditionPercent, conditionTone } from "./format";

/** Condition percentage and a short bar. Green at full, amber from 50%, red below that. */
export function ConditionMark(props: { condition: number }) {
  const tone = conditionTone(props.condition);
  const pct = conditionPercent(props.condition);
  return (
    <span className={`condition ${tone}`} data-condition={tone} data-condition-pct={pct} title={`Condition ${pct}%`}>
      <span className="condition-meter" aria-hidden="true">
        <span className="condition-fill" style={{ width: `${pct}%` }} />
      </span>
      <span className="condition-read">{pct}%</span>
    </span>
  );
}
