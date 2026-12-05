import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';

export default function AthletePlanAdjustmentReview({ athleteId, onApplied, disabled = false, reflectionWorkoutId = null }) {
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [includeEffort,setIncludeEffort]=useState(false);

  async function preview() {
    setBusy(true); setError(''); setNotice(''); setProposal(null); setSelected([]);
    try {
      const res = await base44.functions.invoke('requestMicroadjustment', {
        athlete_id: athleteId, mode: 'preview',
        ...(reflectionWorkoutId&&includeEffort?{
          reflection_workout_id:reflectionWorkoutId,consent_to_rpe:true,
        }:{}),
      });
      const data = res?.data;
      if (!data?.success || data?.mode !== 'preview' || !Array.isArray(data.proposed)) {
        throw new Error('Coaching suggestions are unavailable. Your plan is unchanged.');
      }
      if(reflectionWorkoutId&&includeEffort&&!data.reflection_rpe_included)
        throw new Error('The saved effort rating was not confirmed in the suggestion. Your plan is unchanged.');
      setProposal(data);
      if (!data.approval_available) setNotice('Approval is not configured in this environment. Your plan remains unchanged.');
    } catch (e) { setError(e?.response?.data?.error || e?.message || 'Could not prepare suggestions.'); }
    finally { setBusy(false); }
  }

  async function approve() {
    if (!proposal?.approval_available || selected.length === 0 || busy) return;
    setBusy(true); setError(''); setNotice('');
    const approved = proposal.proposed.filter(p => selected.includes(p.id));
    try {
      const res = await base44.functions.invoke('requestMicroadjustment', {
        athlete_id: athleteId, mode: 'approve', approved_adjustments: approved,
      });
      if (!res?.data?.success || res?.data?.mode !== 'approve') {
        throw new Error('Changes were not confirmed. Reload the schedule before retrying.');
      }
      setProposal(null); setSelected([]);
      setNotice('Request accepted. Reload and verify your updated training schedule.');
      if (onApplied) await onApplied();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Approval failed. No change has been confirmed.');
      setProposal(null); setSelected([]);
    } finally { setBusy(false); }
  }

  return (
    <section aria-labelledby="coaching-adjustments" className="rounded-xl border p-4 space-y-3">
      <div className="space-y-1">
        <h2 id="coaching-adjustments" className="text-base font-semibold">Review possible plan adjustments</h2>
        <p className="text-sm text-muted-foreground">
          Coaching uses recorded workouts and available recovery context. These observations do not establish injury
          risk, medical clearance or a guaranteed response. Nothing changes without your approval.
        </p>
      </div>
      {reflectionWorkoutId && <label className="flex items-start gap-3 rounded-lg border border-border bg-secondary/25 p-3 text-sm">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={includeEffort}
          disabled={busy||disabled} onChange={e=>{setIncludeEffort(e.target.checked);setProposal(null);setSelected([]);setNotice('');}} />
        <span><strong className="block">Include my saved effort rating in this coaching preview</strong>
          <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">Optional, one-time sharing of RPE with the AI plan-preview service. Your private note is never shared. Your plan cannot change automatically.</span>
        </span>
      </label>}
      <Button type="button" size="sm" variant="outline" disabled={busy || disabled} onClick={preview}>
        {busy ? 'Checking…' : 'Get coaching suggestions'}
      </Button>
      {disabled && <p role="status" className="text-sm text-muted-foreground">Plan changes are unavailable while a coaching hold applies.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {proposal && (
        <div className="space-y-3">
          <p className="text-sm">{proposal.summary || 'Review each suggestion before approving.'}</p>
          {proposal.reflection_rpe_included&&<p className="text-xs font-medium">Your saved effort rating was included for this preview; your private note was excluded.</p>}
          <p className="text-xs text-muted-foreground">
            Evidence quality: {proposal.evidence?.confidence || 'limited'}. Choose one proposed session change at a time. Suggestions expire after 10 minutes.
            Missing recordings and recovery signals may affect the result.
          </p>
          {proposal.proposed.length === 0 && <p role="status" className="text-sm">No supported changes were proposed.</p>}
          {proposal.proposed.map(p => (
            <label key={p.id} className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer">
              <input type="radio" name="coaching-approval-selection" className="mt-1" checked={selected.includes(p.id)}
                disabled={!proposal.approval_available || busy}
                onChange={e => setSelected(e.target.checked ? [p.id] : [])} />
              <span className="space-y-1 text-sm">
                <span className="block font-medium">{p.sport} · {p.date}</span>
                <span className="block">From {p.expected_duration_minutes} min ({p.expected_intensity_zone || 'unspecified'})
                  {' '}to {p.new_duration_minutes} min ({p.new_intensity_zone || 'unspecified'})</span>
                <span className="block text-muted-foreground">{p.rationale || 'No individualized explanation available.'}</span>
              </span>
            </label>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || !proposal.approval_available || selected.length === 0} onClick={approve}>
              {busy ? 'Applying…' : `Approve ${selected.length} selected change${selected.length === 1 ? '' : 's'}`}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setProposal(null); setSelected([]); }}>
              Discard proposals
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
