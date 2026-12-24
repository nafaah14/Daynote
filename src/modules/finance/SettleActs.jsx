import { Button, Select } from '../../core/ui/components';
import { keyOf, OUTSIDE } from './balance';
import { setOther, notMine, settleMove, clearGone, saveKeepOne, saveTurn, turnRight, outOfDebt } from './store';

const NOT_MINE = 'not-mine';

/** An account's name, for the sentences. */
export const namer = (fin) => (k) => (k === OUTSIDE ? 'an account that isn’t here' : fin.settings.accounts.byKey.get(k)?.name || k || 'an unknown account');

/**
 * The buttons that settle one thing settle.js lists (`m`): on the pinned card, and in the
 * transaction itself. `onTie` opens the list to pick the transaction at the other end.
 */
export function SettleActs({ fin, m, label, onTie }) {
  const { t, why } = m;
  const act = (text, run) => <Button size="sm" variant="outline" onClick={run}>{text}</Button>;
  if (why === 'gone') {
    return (
      <>
        {act('Clear the tie', () => clearGone(fin, t))}
        {onTie && t.data.moveWith && act('Tie to another', onTie)}
      </>
    );
  }
  if (why === 'twice' && m.debt) {
    return (
      <>
        {act('Keep it in Owed', () => saveKeepOne(fin, t, 'owed'))}
        {act('Take it out of Owed', () => outOfDebt(fin, m.debt, t.id))}
      </>
    );
  }
  if (why === 'twice') {
    return (
      <>
        {act('Keep the move', () => saveKeepOne(fin, t, 'move'))}
        {act('Keep the split', () => saveKeepOne(fin, t, 'split'))}
      </>
    );
  }
  if (why === 'turned') {
    return (
      <>
        {act('Put it back', () => saveTurn(fin, t))}
        {act('I’m sure', () => turnRight(fin, t))}
      </>
    );
  }
  if (why === 'differ') {
    return (
      <>
        {act('It’s right', () => settleMove(fin, t))}
        {onTie && act('Tie to another', onTie)}
      </>
    );
  }
  const pick = (v) => {
    if (v === NOT_MINE) notMine(fin, t);
    else if (v) setOther(fin, t, v);
  };
  return (
    <>
      {why === 'missing' && act('It’s right', () => settleMove(fin, t))}
      {onTie && act('Find it', onTie)}
      <Select value="" aria-label={label} onChange={(e) => pick(e.target.value)}>
        <option value="">{why === 'missing' ? 'Change…' : why === 'card' ? 'Pick the card…' : 'Pick the account…'}</option>
        {fin.settings.accounts.list.filter((a) => !a.closed && a.key !== keyOf(t.data, fin.settings.accounts) && (why !== 'card' || a.kind === 'card'))
          .map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
        <option value={OUTSIDE}>My account that isn’t here</option>
        <option value={NOT_MINE}>Not my account: someone else</option>
      </Select>
    </>
  );
}
