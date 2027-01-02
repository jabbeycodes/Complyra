import { useState, type ReactNode } from 'react';
import { Modal, formatDateLong } from '../../components';
import { deriveGerResolutionDisplay, gerEventTime, type GerReport } from '../../data/ger';
import { gerDetailRows, gerToldLines } from '../../data/gerTypeQuestions';

/** The source is passed by the already-scoped list, never fetched by an untrusted ID. */
export default function EventReportSource({report,personName,siteName,onOpenPerson,onOpenReport,children}:{report:GerReport;personName:string;siteName:string;onOpenPerson:()=>void;onOpenReport?:()=>void;children:ReactNode}) {
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="record-row-main" onClick={()=>setOpen(true)}>{children}</button>
    {open && <Modal title="Event report (GER)" onClose={()=>setOpen(false)} wide>
      <h3>{report.eventType} — {personName}</h3><p>Record {report.id} · {siteName} · {formatDateLong(report.eventDate)}{report.eventTime ? ` at ${gerEventTime(report.eventTime)}` : ''}</p>
      <p>Status: {report.status} · Severity: {report.severity}</p><p>{report.description}</p>
      {gerDetailRows(report.eventType, report.typeDetails, report.status).map(([label,value])=><p key={label}>{label}{label.endsWith('?') ? '' : ':'} {value}</p>)}
      {gerToldLines(report.eventType, report.typeDetails).map((line)=><p key={line}>{line}</p>)}
      <p>Immediate actions: {report.immediateActions || 'Not recorded'}</p><p>Review: {report.reviewNote || 'Not recorded'}</p>
      <p>Follow-up: {deriveGerResolutionDisplay(report)} · due {report.resolutionDueOn ? formatDateLong(report.resolutionDueOn) : 'Not recorded'}</p>
      <p>Investigation: {report.investigationNotes || 'Not recorded'}</p><p>Closure: {report.closureNote || 'Not recorded'}</p>
      <div className="form-actions">
      {onOpenReport && <button type="button" className="button primary" onClick={()=>{setOpen(false);onOpenReport();}}>Open event report</button>}
      <button type="button" className="button" onClick={()=>{setOpen(false);onOpenPerson();}}>Open Individual chart</button>
      </div>
    </Modal>}
  </>;
}
