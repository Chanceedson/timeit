import { useId } from 'react';

type Props = {
  cohorts: string[];
  attending: string[];
  selected: string[];
  change: (next: string[]) => void;
  enabled?: boolean;
  id?: string;
};

export function RetakerCohorts({ cohorts, attending, selected, change, enabled = true, id }: Props) {
  const label = useId();
  const years = new Map<string, number>();
  for (const name of attending) {
    const match = /^(.+)-Y(\d+)$/.exec(name.toUpperCase());
    if (match) years.set(match[1], Math.min(years.get(match[1]) ?? Infinity, Number(match[2])));
  }
  const eligible = cohorts.filter(c => !attending.includes(c));
  const suggested = eligible.filter(c => {
    const match = /^(.+)-Y(\d+)$/.exec(c.toUpperCase());
    return match && Number(match[2]) > (years.get(match[1]) ?? Infinity);
  });
  const choices = (names: string[]) => names.map(c => {
    const active = selected.includes(c);
    return <button key={c} type="button" className={active ? 'chip on' : 'chip'} aria-pressed={active}
      onClick={() => change(active ? selected.filter(other => other !== c) : [...selected, c])}>{c}</button>;
  });
  return <div className="retrow" id={id} tabIndex={-1} role="group" aria-labelledby={label}>
    <strong id={label}>Which cohorts have students retaking this Course Unit? (Optional)</strong>
    {eligible.length ? <>
      <p className="muted small">Select their current cohorts. Your choices apply to all sessions of this Course Unit.</p>
      {suggested.length > 0 && <div className="chips"><span className="muted small">Suggested</span>{choices(suggested)}</div>}
      {eligible.length > suggested.length && <div className="chips">
        {suggested.length > 0 && <span className="muted small">Other cohorts</span>}
        {choices(eligible.filter(c => !suggested.includes(c)))}
      </div>}
    </> : <p className="muted small">No other registered cohorts are available.</p>}
    {!enabled && selected.length > 0 && <p className="note">Selections are saved. Enable retaker clash avoidance in Rules to use them when scheduling.</p>}
  </div>;
}
