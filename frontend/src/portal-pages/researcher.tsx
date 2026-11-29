'use client';
import {useEffect,useState} from 'react';
import { api, ApiError } from '@/lib/auth';
import {Shell,Gate,Metric} from '@/components/portal';
import { resourceLabel } from '@/lib/display-labels';
import { ResearchRequests } from '@/components/research-requests';
import { downloadJson } from '@/lib/download';
type Grant={projectName:string;purpose:string;expiresAt:string;mode:string};
type Analytics={resourceCounts:{resourceType:string;count:number}[];minimumCellSize:number;mode:string;suppressedSmallCells:boolean;unit?:string};
export function App(){
 return <Gate role="Researcher"><Dashboard /></Gate>;
}

function Dashboard(){
 const [grant,setGrant]=useState<Grant|null>(null),[analytics,setAnalytics]=useState<Analytics|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true);
 async function refresh(){setBusy(true);try{const [g,a]=await Promise.all([api<Grant>('/research/me'),api<Analytics>('/research/aggregates')]);setGrant(g);setAnalytics(a);setError('');}catch(e){
  setGrant(null);setAnalytics(null);setError(e instanceof ApiError && e.status===403?'':String(e));
 }finally{setBusy(false);}}
 async function exportApproved() {
  setBusy(true);setError('');
  try {
   const result=await api<Analytics>('/research/aggregates');
   downloadJson('lankahealthchain-approved-aggregates.json',result);
  } catch(e) { setError(String(e)); } finally { setBusy(false); }
 }
 useEffect(()=>{void refresh();},[]);
 return <Shell title="Research insights" subtitle="Request and view approved aggregate statistics." role="Researcher"
   sections={[[ 'research-requests','Research requests'],['research-analytics','Approved analytics']]}>
 {error&&<div className="notice error" role="alert">{error}</div>}
 {grant&&<section className="card"><h2>{grant.projectName}</h2><p className="muted">{grant.purpose}</p><p className="muted">Grant expiry: {new Date(grant.expiresAt).toLocaleString()} · {grant.mode}</p></section>}
 <div className="metric-grid"><Metric label="Visible resource categories" value={analytics?.resourceCounts.length??'—'}/><Metric label="Minimum group size" value={analytics?.minimumCellSize??'—'}/><Metric label="Patient-level data" value="None"/></div>
 <ResearchRequests />
 <div className="section-head"><h2 id="research-analytics">Synthetic FHIR resource distribution</h2><div className="actions">
  <button className="btn secondary" disabled={busy} onClick={refresh}>Refresh</button>
  {analytics&&<button className="btn secondary" disabled={busy} onClick={exportApproved}>Export approved aggregates</button>}
 </div></div>
 <section className="card" aria-busy={busy}>{analytics?analytics.resourceCounts.length?analytics.resourceCounts.map(item=><div className="record" key={item.resourceType}><div className="record-title">{resourceLabel(item.resourceType)}</div><span className="pill">{item.count} {analytics.unit==='PATIENTS'?'patients':'records'}</span></div>):<p className="empty">No qualifying aggregate groups available.</p>:busy?<p className="empty" role="status">Loading research aggregates…</p>:<p className="empty">An active grant is required for aggregate data.</p>}
 {analytics&&<p className="muted">Groups with fewer than {analytics.minimumCellSize} observations are suppressed.</p>}</section>
 <div className="notice warning">Research is disabled in production. Synthetic test data and these aggregate counts are not suitable for medical conclusions or external research publication.</div>
 </Shell>;
}
