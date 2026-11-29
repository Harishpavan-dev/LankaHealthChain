'use client';
import {useEffect,useState} from 'react';
import { api } from '@/lib/auth';
import {Shell,Gate,Metric} from '@/components/portal';
import {Investigations} from '@/components/investigations';
import {TextField,formValues} from '@/components/onboarding-fields';
import {downloadJson} from '@/lib/download';
type Event={id:string;action:string;outcome:string;createdAt:string;targetKind?:string};
type Page<T>={items:T[];nextCursor:string|null};
type Summary={access:{action:string;outcome:string;count:number}[];administrative:{action:string;outcome:string;count:number}[];clinicalDataExposed:false};
export function App(){
 return <Gate role="Security Auditor"><Dashboard /></Gate>;
}

function Dashboard(){
 const [summary,setSummary]=useState<Summary|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true);
 const [events,setEvents]=useState<Event[]>([]),[next,setNext]=useState<string|null>(null);
 const [adminEvents,setAdminEvents]=useState<Event[]>([]),[adminNext,setAdminNext]=useState<string|null>(null);
 const [selectedEvent,setSelectedEvent]=useState('');
 const [filters,setFilters]=useState<Record<string,string>>({});
 function path(admin:boolean,options:Record<string,string>,cursor?:string) {
  return `/security-audit/${admin?'admin-events':'events'}/page?${new URLSearchParams({limit:'25',...options,...(cursor?{cursor}:{})})}`;
 }
 async function refresh(options=filters){setBusy(true);try{const [s,e,a]=await Promise.all([
 api<Summary>('/security-audit/summary'),api<Page<Event>>(path(false,options)),api<Page<Event>>(path(true,options))]);
 setSummary(s);setEvents(e.items);setNext(e.nextCursor);setAdminEvents(a.items);setAdminNext(a.nextCursor);setError('');
 }catch(e){setError(String(e));}finally{setBusy(false);}}
 useEffect(()=>{void refresh();},[]);
 async function loadMore(isAdmin:boolean){const cursor=isAdmin?adminNext:next;if(!cursor)return;setBusy(true);
 try{const page=await api<Page<Event>>(path(isAdmin,filters,cursor));
 if(isAdmin){setAdminEvents(prev=>[...prev,...page.items]);setAdminNext(page.nextCursor);}else{setEvents(prev=>[...prev,...page.items]);setNext(page.nextCursor);}
 }catch(e){setError(String(e));}finally{setBusy(false);}}
 async function exportEvents() {
  setBusy(true);setError('');
  try {
   const query=new URLSearchParams({limit:'100',...filters});
   const [access,administrative]=await Promise.all([
    api<Page<Event>>('/security-audit/events/page?'+query),api<Page<Event>>('/security-audit/admin-events/page?'+query),
   ]);
   downloadJson('lankahealthchain-audit-export.json',{exportedAt:new Date().toISOString(),access:access.items,administrative:administrative.items,
    truncated:Boolean(access.nextCursor||administrative.nextCursor)});
  } catch(e){setError(String(e));} finally{setBusy(false);}
 }
 return <Shell role="Security Auditor" title="Security & audit" subtitle="Review de-identified access and administrative events."
  sections={[[ 'security-outcomes','Security outcomes'],['access-events','Access events'],['administrative-events','Administrative events'],['investigations','Investigations']]}>
 {error&&<div className="notice error" role="alert">{error}</div>}
 <div className="metric-grid"><Metric label="Access event categories" value={summary?.access.length??'—'}/><Metric label="Administrative categories" value={summary?.administrative.length??'—'}/><Metric label="Clinical records exposed" value="0"/></div>
 <div className="section-head"><h2 id="security-outcomes">Security outcomes</h2><button className="btn secondary" disabled={busy} onClick={()=>refresh()}>Refresh</button></div>
 <section className="card" aria-busy={busy}>{summary?summary.access.map(a=><div key={`${a.action}:${a.outcome}`} className="record"><div><div className="record-title">{a.action}</div><div className="record-meta">{a.outcome}</div></div><span className="pill">{a.count} events</span></div>):<p className="empty" role="status">{busy?'Loading audit summary…':'Audit summary is unavailable.'}</p>}</section>
 <div className="section-head"><h2 id="access-events">Access audit events</h2>
  <button className="btn secondary" disabled={busy} onClick={exportEvents}>Export recent filtered events</button>
 </div>
 <form className="card" onSubmit={event=>{
  event.preventDefault();const values=formValues(event.currentTarget);setFilters(values);void refresh(values);
 }}>
  <div className="form-grid">
   <TextField label="Action code" name="action" maxLength={80} />
   <TextField label="Hospital UUID" name="hospitalId" />
   <TextField label="Actor subject" name="actorSub" maxLength={128} />
   <TextField label="From (UTC)" name="from" type="date" />
   <TextField label="Through (UTC)" name="to" type="date" />
  </div>
  <button className="btn" disabled={busy}>Filter audit events</button>
 </form>
 <section className="card">{events.length===0&&summary?<p className="empty">No access events available.</p>:events.map(e=><div key={e.id} className="record"><div><div className="record-title">{e.action}</div><div className="record-meta">{new Date(e.createdAt).toLocaleString()}</div></div><div className="actions"><span className="pill">{e.outcome}</span><a className="btn secondary" href="#investigations" onClick={()=>setSelectedEvent(e.id)}>Use in investigation</a></div></div>)}
 {next&&<button className="btn secondary" disabled={busy} onClick={()=>loadMore(false)}>Load more</button>}</section>
 <div className="section-head"><h2 id="administrative-events">Administrative events</h2></div>
 <section className="card">{adminEvents.length===0&&summary?<p className="empty">No administrative events available.</p>:adminEvents.map(e=><div key={e.id} className="record"><div><div className="record-title">{e.action}</div><div className="record-meta">{e.targetKind} · {new Date(e.createdAt).toLocaleString()}</div></div><span className="pill">{e.outcome}</span></div>)}
 {adminNext&&<button className="btn secondary" disabled={busy} onClick={()=>loadMore(true)}>Load more</button>}</section>
 <Investigations eventId={selectedEvent} />
 <div className="notice warning">Patient IDs, clinical FHIR data, actor subjects, and free-text metadata are deliberately excluded from audit responses.</div>
 </Shell>;
}
