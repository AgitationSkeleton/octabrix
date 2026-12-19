/**
 * Team picker: shown on joining play when teams are on and automatic assignment is off. A grey
 * period panel with one big bevelled button per team, in the team's colour, with its player count.
 */
import { TEAM_NAMES } from '../play/teams';

export function openTeamPicker(colors: string[], counts: number[], onPick: (team: number) => void): HTMLDivElement {
  document.querySelector('.team-picker')?.remove();
  const d = document.createElement('div');
  d.className = 'team-picker';
  const box = document.createElement('div');
  box.className = 'team-picker-box';
  const h = document.createElement('div');
  h.className = 'team-picker-title';
  h.textContent = 'Choose your team!';
  const row = document.createElement('div');
  row.className = 'team-picker-row';
  colors.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'team-button';
    b.dataset.team = String(i);
    b.style.setProperty('--team', c);
    const name = document.createElement('span');
    name.className = 'team-name';
    name.textContent = TEAM_NAMES[i];
    const n = document.createElement('span');
    n.className = 'team-count';
    const k = counts[i] ?? 0;
    n.textContent = `${k} player${k === 1 ? '' : 's'}`;
    b.append(name, n);
    b.addEventListener('mousedown', (e) => e.stopPropagation());
    b.addEventListener('click', () => {
      d.remove();
      onPick(i);
    });
    row.append(b);
  });
  box.append(h, row);
  d.append(box);
  document.body.append(d);
  return d;
}
