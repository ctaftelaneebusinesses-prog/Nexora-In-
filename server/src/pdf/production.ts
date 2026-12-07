/** Print layouts for the schedule, call sheet, shot list and storyboard. */
import {
  CallSheetData,
  STRIP_COLORS,
  stripKind,
  formatDate,
  formatTime,
  formatEighths,
  formatMinutes,
  toMinutes,
  scheduleWarnings,
} from '@nexora/shared';
import type { loadSchedule } from '../routes/schedule';
import { escapeHtml } from '../lib/mail';
import { dataUri } from '../lib/storage';
import { htmlToPdf } from './render';

const e = (v: unknown) => escapeHtml(String(v ?? '')).replace(/\n/g, '<br>');
const t = (v: string) => e(formatTime(v) || '-');

const BASE = `*{box-sizing:border-box}
body{margin:0;font:9pt/1.35 Inter,'Noto Sans Telugu',Arial,sans-serif;color:#111827}
h1{font-size:17pt;margin:0}h2{font-size:9pt;text-transform:uppercase;letter-spacing:1px;color:#8a4f2a;margin:12px 0 4px;border-bottom:1.5px solid #8a4f2a;padding-bottom:2px;break-after:avoid}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:3px 5px;text-align:left;vertical-align:top}
th{background:#f1f5f9;font-size:7.5pt;text-transform:uppercase;letter-spacing:.4px}tr{break-inside:avoid}
.muted{color:#6b7280}.grid{display:flex;gap:10px}.grid>div{flex:1}`;

const table = (headers: string[], rows: string[][], rowStyle: (i: number) => string = () => '') =>
  `<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r, i) => `<tr style="${rowStyle(i)}">${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

const page = (landscape = false) => ({
  format: 'a4' as const,
  landscape,
  margin: { top: '12mm', bottom: '14mm', left: '10mm', right: '10mm' },
});

const INT_EXT: Record<string, string> = { INT: 'INT', EXT: 'EXT', INT_EXT: 'INT/EXT', EST: 'EST' };

export async function schedulePdf(title: string, data: Awaited<ReturnType<typeof loadSchedule>>) {
  const castName = new Map(data.characters.map((c) => [c.id, c.name]));
  const warnings = scheduleWarnings(
    data.days.map((d) => ({
      id: d.id,
      dayNumber: d.dayNumber,
      date: d.date,
      location: d.location
        ? { id: d.location.id, name: d.location.name, availability: d.location.availability as { from: string; to: string }[] }
        : null,
      scenes: d.scenes.map((s) => ({
        id: s.id,
        sceneNumber: s.scene.number,
        startTime: s.startTime,
        endTime: s.endTime,
        cast: s.castIds.map((id) => {
          const c = data.characters.find((x) => x.id === id);
          return { key: c?.actorUserId || c?.actorName || id, label: c?.actorName || c?.name || 'Actor' };
        }),
      })),
    })),
  );
  const body =
    `<h1>${e(title)}</h1><div class="muted">Shooting schedule</div>` +
    (warnings.length ? `<h2>Warnings</h2><ul>${warnings.map((w) => `<li>${e(w.message)}</li>`).join('')}</ul>` : '') +
    data.days
      .map((d) => {
        const pages = d.scenes.reduce((n, s) => n + s.scene.pageLength, 0);
        const minutes = d.scenes.reduce(
          (n, s) => n + (s.startTime && s.endTime ? Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime)) : 0),
          0,
        );
        return `<h2>Day ${d.dayNumber} · ${e(formatDate(d.date) || 'Date to be decided')} · ${e(d.location?.name ?? 'Location to be decided')}</h2>
<div class="muted">Unit call ${t(d.unitCall)} · Shoot ${t(d.shootStart)} · Lunch ${t(d.lunch)} · Wrap ${t(d.wrap)}</div>
${table(
  ['Time', 'Sc', 'I/E', 'Set', 'D/N', 'Pages', 'Cast', 'Notes'],
  d.scenes.map((s) => [
    s.startTime ? `${t(s.startTime)} – ${t(s.endTime)}` : '',
    String(s.scene.number),
    INT_EXT[s.scene.intExt],
    e(s.scene.locationText),
    e(s.scene.timeOfDay),
    formatEighths(s.scene.pageLength),
    e(s.castIds.map((id) => castName.get(id)).filter(Boolean).join(', ')),
    e(s.notes),
  ]),
  (i) => `background:${STRIP_COLORS[stripKind(d.scenes[i].scene.intExt, d.scenes[i].scene.timeOfDay)].bg}`,
)}
<div style="text-align:right;font-weight:600">${d.scenes.length} scenes · ${formatEighths(pages)} pages · ${formatMinutes(minutes)}</div>`;
      })
      .join('');
  return htmlToPdf(body, BASE, page(true));
}

export async function callSheetPdf(d: CallSheetData, version: number, highlightKey?: string) {
  const mine = (id: string) => (id === highlightKey ? 'background:#fef08a;font-weight:700' : '');
  const requirements = Object.entries({
    Props: d.requirements.props,
    Costumes: d.requirements.costumes,
    'Special equipment': d.requirements.equipment,
    Vehicles: d.requirements.vehicles,
    Catering: d.requirements.catering,
  }).filter(([, v]) => v);
  const body = `
<div class="top">
  <div><h1>${e(d.production.title)}</h1>
    <div>Director: <b>${e(d.production.director || '-')}</b><br>Producer: <b>${e(d.production.producer || '-')}</b></div></div>
  <div class="call"><small>GENERAL CREW CALL</small><strong>${t(d.times.crewCall)}</strong></div>
  <div style="text-align:right"><b style="font-size:12pt">Day ${d.production.dayNumber} of ${d.production.totalDays}</b><br>${e(formatDate(d.production.date))}<br><span class="muted">Call sheet v${version}</span></div>
</div>
${table(['Shooting call', 'Lunch', 'Est. wrap', 'Weather'], [[
  t(d.times.shootingCall),
  t(d.times.lunch),
  t(d.times.wrap),
  d.weather
    ? `${Math.round(d.weather.tempMin)}–${Math.round(d.weather.tempMax)}°C · Rain ${d.weather.rain}% · Sunrise ${t(d.weather.sunrise)} · Sunset ${t(d.weather.sunset)}`
    : '-',
]])}
<h2>Location</h2>
${table(['Location', 'Address / map', 'Parking', 'Nearest hospital'], d.locations.map((l) => [
  `<b>${e(l.name)}</b>`,
  `${e(l.address)}${l.mapUrl ? `<br><a href="${e(l.mapUrl)}">Open map</a>` : ''}`,
  e(l.parking),
  [l.hospital.name, l.hospital.address, l.hospital.phone].filter(Boolean).map(e).join('<br>'),
]))}
${d.emergencyContacts.length ? `<div><b>Emergency:</b> ${d.emergencyContacts.map((c) => `${e(c.name)} ${e(c.phone)}`).join(' · ')}</div>` : ''}
<h2>Scenes</h2>
${table(['Sc', 'I/E', 'Set / location', 'D/N', 'Description', 'Pages', 'Cast #'], d.scenes.map((s) => [e(s.number), e(s.intExt), e(s.location), e(s.dayNight), e(s.description), e(s.pages), e(s.cast)]))}
<h2>Cast</h2>
${table(['#', 'Actor', 'Character', 'Pickup', 'Make-up', 'Wardrobe', 'On set', 'Remarks'], d.cast.map((c) => [e(c.number), e(c.actor), e(c.character), t(c.pickup), t(c.makeup), t(c.wardrobe), t(c.onSet), e(c.remarks)]), (i) => mine(d.cast[i].id))}
<h2>Crew</h2>
${table(['Name', 'Department', 'Role', 'Call', 'Phone'], d.crew.map((c) => [e(c.name), e(c.department), e(c.role), t(c.callTime), e(c.phone)]), (i) => mine(d.crew[i].id))}
${d.shots.length ? `<h2>Shots</h2>${table(['Sc', 'Shot', 'Size', 'Description'], d.shots.map((s) => [e(s.scene), e(s.shot), e(s.size), e(s.description)]))}` : ''}
${requirements.length ? `<h2>Requirements</h2>${table(['Item', 'Details'], requirements.map(([k, v]) => [k, e(v)]))}` : ''}
${d.notes ? `<h2>General notes</h2><div>${e(d.notes)}</div>` : ''}
${d.safetyNotes ? `<h2>Safety</h2><div>${e(d.safetyNotes)}</div>` : ''}`;
  const css = `${BASE}
.top{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:8px;border-bottom:3px solid #1b2a3d;padding-bottom:8px}
.top>div:not(.call){flex:1}
.call{border:2.5px solid #1b2a3d;border-radius:8px;padding:6px 20px;text-align:center}
.call small{display:block;letter-spacing:1.5px;font-weight:700;font-size:7.5pt}.call strong{font-size:30pt;line-height:1.1}`;
  return htmlToPdf(body, css, page());
}

interface ShotRow {
  scene: { number: number } | null;
  shotNumber: string;
  size: string;
  angle: string;
  movement: string;
  lens: string;
  equipment: string;
  frameRate: string;
  description: string;
  sound: string;
  estMinutes: number;
  status: string;
  frames: { thumbUrl: string }[];
}

export async function shotListPdf(title: string, shots: ShotRow[], total: string) {
  const images = await Promise.all(shots.map((s) => dataUri(s.frames[0]?.thumbUrl)));
  const body =
    `<h1>${e(title)}</h1><div class="muted">Shot list · ${shots.length} shots · estimated ${total}</div><h2>Shots</h2>` +
    table(
      ['Sc', 'Shot', 'Frame', 'Size', 'Angle', 'Movement', 'Lens', 'Equipment', 'FPS', 'Description', 'Sound', 'Min', 'Status'],
      shots.map((s, i) => [
        String(s.scene?.number ?? ''),
        `<b>${e(s.shotNumber)}</b>`,
        images[i] ? `<img src="${images[i]}" style="width:70px">` : '',
        e(s.size), e(s.angle), e(s.movement), e(s.lens), e(s.equipment), e(s.frameRate), e(s.description), e(s.sound),
        String(s.estMinutes),
        s.status.toLowerCase(),
      ]),
    );
  return htmlToPdf(body, BASE, page(true));
}

interface FrameRow {
  imageUrl: string;
  scene: { number: number } | null;
  shot: { shotNumber: string } | null;
  description: string;
  dialogue: string;
  cameraSize: string;
  cameraAngle: string;
  cameraMovement: string;
  durationSec: number;
  notes: string;
  soundCue: string;
}

export async function storyboardPdf(title: string, frames: FrameRow[], perPage: 3 | 6) {
  const images = await Promise.all(frames.map((f) => dataUri(f.imageUrl)));
  const field = (label: string, value: string) => (value ? `<div><b>${label}:</b> ${e(value)}</div>` : '');
  const card = (f: FrameRow, i: number) => `<div class="frame">
<div class="img">${images[i] ? `<img src="${images[i]}">` : ''}</div>
<div class="text"><div class="head">#${i + 1}${f.scene ? ` · Scene ${f.scene.number}` : ''}${f.shot ? ` · Shot ${e(f.shot.shotNumber)}` : ''} · ${f.durationSec}s</div>
${field('Action', f.description)}${field('Dialogue / VO', f.dialogue)}${field('Camera', [f.cameraSize, f.cameraAngle, f.cameraMovement].filter(Boolean).join(', '))}${field('Sound', f.soundCue)}${field('Notes', f.notes)}</div></div>`;
  const pages: string[] = [];
  for (let i = 0; i < frames.length; i += perPage) {
    pages.push(
      `<section><header><b>${e(title)}</b><span>Storyboard · page ${pages.length + 1}</span></header><div class="p${perPage}">${frames
        .slice(i, i + perPage)
        .map((f, j) => card(f, i + j))
        .join('')}</div></section>`,
    );
  }
  const css = `${BASE}
section{height:270mm;overflow:hidden;break-after:page}section:last-child{break-after:auto}
header{display:flex;justify-content:space-between;border-bottom:2px solid #1b2a3d;padding-bottom:4px;margin-bottom:8px}
.frame{border:1px solid #cbd5e1;border-radius:4px;overflow:hidden}
.img{aspect-ratio:16/9;background:#0f172a}.img img{width:100%;height:100%;object-fit:contain;display:block}
.text{padding:5px 7px;font-size:8pt;overflow:hidden}.head{font-weight:700;margin-bottom:3px}
.p3{display:grid;grid-template-rows:repeat(3,83mm);gap:5mm}.p3 .frame{display:grid;grid-template-columns:118mm 1fr}.p3 .img{align-self:center}
.p6{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(3,83mm);gap:5mm}.p6 .text{max-height:30mm}`;
  return htmlToPdf(pages.join('') || '<p>No frames yet.</p>', css, page());
}
