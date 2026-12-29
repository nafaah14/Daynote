import { useNavigate } from 'react-router-dom';
import { useRepo } from '../../core/db/repo';
import { Button, Field, Sheet } from '../../core/ui/components';
import { dueLabel } from '../../core/dates';
import { describeRule } from './recurrence';
import { snoozedData } from './alarm';

/* ------------------------- from a notification -------------------------- */

const SNOOZES = [
  { label: '10 min', min: 10 }, { label: '30 min', min: 30 }, { label: '1 hour', min: 60 },
  { label: '3 hours', min: 180 }, { label: 'At 6pm', hour: 18 }, { label: 'Tomorrow 8am', hour: 32 },
];
const minutesTo = (hour) => { const d = new Date(); d.setHours(hour, 0, 0, 0); return Math.ceil((d - Date.now()) / 60_000); };

/** Tapping a reminder's notification: finish it, be reminded later, or change it. */
export function DueSheet({ rec, task, onDone, onClose, onEdit }) {
  const repo = useRepo();
  const nav = useNavigate();
  const rule = describeRule(rec.data?.rule);
  const snooze = (min) => { repo.update(rec.id, { data: snoozedData(rec, min) }); onClose(); };
  return (
    <Sheet open onClose={onClose} title={rec.title}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => { onDone(); onClose(); }}>Done</Button>
        </>
      }>
      <p className="rem-due-when">Due {dueLabel(rec.dueAt)}{rule ? ` · ${rule}` : ''}</p>
      {rec.notes && <p className="rem-details">{rec.notes}</p>}
      <Field label="Remind me again">
        <div className="rem-due-grid">
          {SNOOZES.map((s) => {
            const min = s.min ?? minutesTo(s.hour);
            return <Button key={s.label} variant="outline" disabled={min <= 0} onClick={() => snooze(min)}>{s.label}</Button>;
          })}
        </div>
      </Field>
      <div className="rem-due-more">
        <Button size="sm" onClick={onEdit}>Edit reminder</Button>
        {task && <Button size="sm" onClick={() => { onClose(); nav(`/tasks?task=${task.id}`); }}>Open task</Button>}
      </div>
    </Sheet>
  );
}
