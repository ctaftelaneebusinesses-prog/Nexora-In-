import { ReactNode, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Download, Check, X, Phone } from 'lucide-react';
import { CallSheetData, formatDate, formatTime } from '@nexora/shared';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { ErrorBox, Spinner } from '../components/ui';

interface View {
  data: CallSheetData;
  version: number;
  me: { key: string; name: string; callTime: string; status: string };
}

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card p-4">
    <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-accent">{title}</h2>
    {children}
  </section>
);

/** What a recipient sees, designed for a phone. */
export function PublicCallSheet() {
  const { token } = useParams();
  const url = `/cs/${token}`;
  const key = ['cs', token];
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<View>(url), retry: false });
  const respond = useAction((status: string) => api.post(`${url}/respond`, { status }), [key], 'Thank you. Your reply was sent.');

  useEffect(() => {
    if (data) void api.post(`${url}/view`).catch(() => {});
  }, [!!data, url]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const { data: d, me } = data;
  const cast = d.cast.find((c) => c.id === me.key);
  const mine = (id: string) => (id === me.key ? 'bg-yellow-200 font-semibold text-gray-900' : '');

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-3 pb-28">
      <header className="rounded-xl bg-navy p-5 text-center text-white">
        <img src="/logo-mark.png" alt="" className="mx-auto mb-2 h-10 w-10 rounded-lg" />
        <h1 className="text-xl font-bold">{d.production.title}</h1>
        <p className="text-sm text-slate-300">Day {d.production.dayNumber} of {d.production.totalDays} · {formatDate(d.production.date)}</p>
        <div className="mt-3 rounded-lg border-2 border-copper-300 py-3">
          <div className="text-xs font-bold tracking-[0.25em] text-copper-300">{me.name.toUpperCase()}, YOUR CALL TIME</div>
          <div className="text-5xl font-bold">{formatTime(me.callTime)}</div>
        </div>
        <p className="mt-2 text-xs text-slate-300">General crew call {formatTime(d.times.crewCall)} · Shoot {formatTime(d.times.shootingCall)} · Lunch {formatTime(d.times.lunch)} · Wrap {formatTime(d.times.wrap)}</p>
      </header>

      {cast && (cast.pickup || cast.makeup || cast.wardrobe || cast.onSet) && (
        <Card title="Your day">
          <dl className="grid grid-cols-4 gap-2 text-center text-sm">
            {([['Pickup', cast.pickup], ['Make-up', cast.makeup], ['Wardrobe', cast.wardrobe], ['On set', cast.onSet]] as const).map(([label, t]) => (
              <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="font-semibold">{formatTime(t) || '-'}</dd></div>
            ))}
          </dl>
          {cast.remarks && <p className="mt-2 text-sm">{cast.remarks}</p>}
        </Card>
      )}

      {d.locations.map((l, i) => (
        <Card key={i} title={`Location${d.locations.length > 1 ? ` ${i + 1}` : ''}`}>
          <p className="font-semibold">{l.name}</p>
          <p className="text-sm">{l.address}</p>
          {l.parking && <p className="text-sm text-muted">Parking: {l.parking}</p>}
          {/^https?:\/\//i.test(l.mapUrl) && <a href={l.mapUrl} target="_blank" rel="noreferrer" className="btn-outline mt-2"><MapPin className="h-4 w-4" /> Open map</a>}
          {l.hospital.name && (
            <p className="mt-2 text-sm"><b>Nearest hospital:</b> {l.hospital.name}, {l.hospital.address} {l.hospital.phone && <a className="text-accent" href={`tel:${l.hospital.phone}`}>{l.hospital.phone}</a>}</p>
          )}
        </Card>
      ))}

      {d.weather && (
        <Card title="Weather">
          <p className="text-sm">{Math.round(d.weather.tempMin)}–{Math.round(d.weather.tempMax)}°C · Rain {d.weather.rain}% · Sunrise {formatTime(d.weather.sunrise)} · Sunset {formatTime(d.weather.sunset)}</p>
        </Card>
      )}

      {d.emergencyContacts.length > 0 && (
        <Card title="Emergency">
          {d.emergencyContacts.map((c, i) => <a key={i} href={`tel:${c.phone}`} className="mr-3 inline-flex items-center gap-1 text-sm text-accent"><Phone className="h-3.5 w-3.5" /> {c.name}: {c.phone}</a>)}
        </Card>
      )}

      {d.scenes.length > 0 && (
        <Card title="Scenes">
          <ul className="divide-y divide-line text-sm">
            {d.scenes.map((s, i) => (
              <li key={i} className="py-1.5">
                <b>Sc {s.number}</b> · {s.intExt} {s.location} · {s.dayNight} · {s.pages} pg{s.cast && ` · cast ${s.cast}`}
                {s.description && <div className="text-muted">{s.description}</div>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {d.cast.length > 0 && (
        <Card title="Cast">
          <table className="w-full text-sm">
            <tbody>{d.cast.map((c) => <tr key={c.id} className={mine(c.id)}><td className="px-1 py-1">{c.number}</td><td>{c.actor}</td><td>{c.character}</td><td className="px-1 text-right">{formatTime(c.pickup || c.makeup || c.wardrobe || c.onSet)}</td></tr>)}</tbody>
          </table>
        </Card>
      )}

      {d.crew.length > 0 && (
        <Card title="Crew">
          <table className="w-full text-sm">
            <tbody>{d.crew.map((c) => <tr key={c.id} className={mine(c.id)}><td className="px-1 py-1">{c.name}</td><td>{c.role || c.department}</td><td>{c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}</td><td className="px-1 text-right">{formatTime(c.callTime)}</td></tr>)}</tbody>
          </table>
        </Card>
      )}

      {d.shots.length > 0 && (
        <Card title="Shots">
          <ul className="text-sm">{d.shots.map((s, i) => <li key={i}><b>{s.shot}</b> {s.size} {s.description}</li>)}</ul>
        </Card>
      )}

      {Object.values(d.requirements).some(Boolean) && (
        <Card title="Requirements">
          {Object.entries(d.requirements).filter(([, v]) => v).map(([k, v]) => <p key={k} className="whitespace-pre-wrap text-sm"><b className="capitalize">{k}:</b> {v}</p>)}
        </Card>
      )}
      {d.notes && <Card title="Notes"><p className="whitespace-pre-wrap text-sm">{d.notes}</p></Card>}
      {d.safetyNotes && <Card title="Safety"><p className="whitespace-pre-wrap text-sm">{d.safetyNotes}</p></Card>}

      <a className="btn-ghost w-full" href={`/api${url}/pdf`}><Download className="h-4 w-4" /> Download PDF</a>

      <div className="fixed inset-x-0 bottom-0 border-t border-line bg-panel p-3">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <span className="flex-1 text-sm">
            {me.status === 'CONFIRMED' ? 'You confirmed.' : me.status === 'DECLINED' ? "You said you can't make it." : 'Please reply:'}
          </span>
          <button className="btn bg-green-600 text-white" disabled={respond.isPending || me.status === 'CONFIRMED'} onClick={() => respond.mutate('CONFIRMED')}><Check className="h-4 w-4" /> Confirm</button>
          <button className="btn-danger" disabled={respond.isPending || me.status === 'DECLINED'} onClick={() => respond.mutate('DECLINED')}><X className="h-4 w-4" /> Can't make it</button>
        </div>
      </div>
    </div>
  );
}
