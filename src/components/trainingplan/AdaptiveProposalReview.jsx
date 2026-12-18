import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import PlanSimulationPanel from "@/components/response/PlanSimulationPanel";
import { ShieldCheck } from "lucide-react";

function proposalOf(record) {
  if (!record) return null;
  // The serialized copy is authoritative: it is written whole, while the nested
  // object field can be normalised by the entity schema.
  if (typeof record.proposal_json === "string") {
    try {
      const parsed = JSON.parse(record.proposal_json);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Fall through to the structured field.
    }
  }
  if (record.proposal && typeof record.proposal === "object") return record.proposal;
  return null;
}

const signed = (value) =>
  typeof value === "number" && Number.isFinite(value) ? `${value > 0 ? "+" : ""}${Math.round(value * 10) / 10}` : "unchanged";

function ChangeBlock({ proposal }) {
  const original = proposal.original ?? {};
  const proposed = proposal.proposed ?? proposal.proposed_change ?? {};
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-foreground">
          {original.sport ?? proposal.sport ?? "Session"} · {original.date ?? proposal.date}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
          {String(proposal.change_kind ?? "adjustment").replace(/_/g, " ")}
        </span>
      </div>
      <p className="text-foreground">
        <span className="text-muted-foreground">Prescribed:</span>{" "}
        {original.duration_minutes ?? "?"} min ({original.intensity_zone || "unspecified"}){" "}
        <span className="text-muted-foreground">to</span>{" "}
        <span className="font-medium">
          {proposed.duration_minutes ?? "?"} min ({proposed.intensity_zone || "unspecified"})
        </span>
      </p>
      {proposal.reason && <p className="text-muted-foreground">{proposal.reason}</p>}
      {proposal.expected_consequences?.available && (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Expected effect</span> over{" "}
          {proposal.expected_consequences.horizon_days} days, against the plan as written: load{" "}
          {signed(proposal.expected_consequences.load_delta)}, peak fatigue{" "}
          {signed(proposal.expected_consequences.peak_fatigue_delta)}, end fitness{" "}
          {signed(proposal.expected_consequences.end_fitness_delta)}, lowest form{" "}
          {signed(proposal.expected_consequences.lowest_form_delta)}.
        </p>
      )}
      {proposal.expected_benefit && (
        <p>
          <span className="font-medium">Expected benefit:</span> {proposal.expected_benefit}
        </p>
      )}
      {Array.isArray(proposal.trade_offs) && proposal.trade_offs.length > 0 && (
        <p>
          <span className="font-medium">Trade-offs:</span> {proposal.trade_offs.join(" ")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Confidence: {proposal.confidence || "low"}.
        {Array.isArray(proposal.limitations) && proposal.limitations.length > 0
          ? ` ${proposal.limitations.join(" ")}`
          : ""}
      </p>
    </div>
  );
}

export default function AdaptiveProposalReview({ athleteId, disabled = false, onApplied }) {
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [gated, setGated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!athleteId) return;
    setLoading(true);
    setError("");
    try {
      const response = await base44.entities.AthleteAdaptation.filter(
        { athlete_id: athleteId },
        { sort: "-generated_at", limit: 3 },
      );
      const rows = Array.isArray(response) ? response : response?.items ?? [];
      if (rows.length) {
        setRecord(rows[0]);
        return;
      }
      const built = await base44.functions.invoke("athleteAdaptation", { athlete_id: athleteId });
      if (built?.data?.gated) {
        setGated(true);
        return;
      }
      if (built?.data?.adaptation) setRecord(built.data.adaptation);
    } catch {
      setError("Couldn't load the adaptation assessment.");
    } finally {
      setLoading(false);
    }
  }, [athleteId]);

  useEffect(() => {
    load();
  }, [load]);

  async function review() {
    setBusy(true);
    setError("");
    setNotice("");
    setPreview(null);
    setSelected([]);
    try {
      const res = await base44.functions.invoke("requestMicroadjustment", {
        athlete_id: athleteId,
        mode: "preview",
        source: "adaptation",
      });
      const data = res?.data;
      if (!data?.success || data?.mode !== "preview" || !Array.isArray(data.proposed)) {
        throw new Error("The proposal could not be prepared. Your plan is unchanged.");
      }
      setPreview(data);
      if (!data.approval_available) {
        setNotice("Approval is not configured in this environment. Your plan remains unchanged.");
      }
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "Could not prepare the proposal.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!preview?.approval_available || selected.length === 0 || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const approved = preview.proposed.filter((item) => selected.includes(item.id));
    try {
      const res = await base44.functions.invoke("requestMicroadjustment", {
        athlete_id: athleteId,
        mode: "approve",
        approved_adjustments: approved,
      });
      if (!res?.data?.success || res?.data?.mode !== "approve") {
        throw new Error("Changes were not confirmed. Reload the schedule before retrying.");
      }
      setPreview(null);
      setSelected([]);
      setNotice("Change accepted. Reload and verify your updated training schedule.");
      if (onApplied) await onApplied();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "Approval failed. No change has been confirmed.");
      setPreview(null);
      setSelected([]);
    } finally {
      setBusy(false);
    }
  }

  if (!athleteId) return null;

  const proposal = proposalOf(record);
  const changes = Array.isArray(proposal?.proposals) ? proposal.proposals : [];
  const warranted = proposal?.warranted === true && changes.length > 0;

  return (
    <section aria-labelledby="adaptive-adjustment" className="space-y-3 rounded-xl border p-4">
      <div className="space-y-1">
        <h2 id="adaptive-adjustment" className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          Adaptive adjustment
        </h2>
        <p className="text-sm text-muted-foreground">
          Built from your recorded training over twelve weeks: measured performance, modelled load, recovery and plan
          completion. Nothing changes without your approval.
        </p>
      </div>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Reading your recent training…
        </p>
      ) : gated ? (
        <p className="text-sm text-muted-foreground">
          Adaptive adjustment is part of Pro.{" "}
          <Link to="/subscribe" className="text-primary underline underline-offset-2">
            See plans
          </Link>
          .
        </p>
      ) : !proposal ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            No adaptation assessment is available yet, so no plan change is proposed.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={load} disabled={busy}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-md border-l-2 border-l-primary bg-secondary/30 p-3">
            <p className="text-sm font-medium text-foreground">{proposal.headline}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{proposal.summary}</p>
            <p className="mt-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              {String(proposal.decision || "preserve").replace(/_/g, " ")} · {proposal.confidence || "low"} confidence
            </p>
          </div>

          {Array.isArray(proposal.evidence) && proposal.evidence.length > 0 && (
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Supporting measurements
              </p>
              <ul className="grid gap-1 sm:grid-cols-2">
                {proposal.evidence.map((item, index) => (
                  <li key={`evidence-${index}`} className="flex flex-wrap items-baseline gap-1.5 text-sm">
                    <span className="text-muted-foreground">{item.label}:</span>
                    <span className="text-foreground">{item.value}</span>
                    <span className="rounded border border-border px-1 py-px text-[10px] uppercase tracking-wider text-muted-foreground">
                      {item.provenance}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {warranted && (
            <div className="space-y-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Proposed change
              </p>
              {changes.map((change) => (
                <ChangeBlock key={change.id} proposal={change} />
              ))}
              {Array.isArray(proposal.trade_offs) && proposal.trade_offs.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium">Overall trade-offs:</span> {proposal.trade_offs.join(" ")}
                </p>
              )}
              <PlanSimulationPanel athleteId={athleteId} />
            </div>
          )}

          {!warranted && proposal.no_change_reason && (
            <p role="status" className="text-sm text-muted-foreground">
              No change is proposed: {String(proposal.no_change_reason).replace(/_/g, " ")}.
            </p>
          )}

          {disabled && (
            <p role="status" className="text-sm text-muted-foreground">
              Plan changes are unavailable while a coaching hold applies.
            </p>
          )}

          {warranted && !disabled && !preview && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={review}>
              {busy ? "Preparing…" : "Review for approval"}
            </Button>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}

          {preview && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Evidence quality: {preview.evidence?.confidence || preview.adaptation?.confidence || "limited"}. Choose
                one proposed session change at a time. Suggestions expire after 10 minutes.
              </p>
              {preview.proposed.length === 0 && (
                <p role="status" className="text-sm">
                  No supported changes were proposed.
                </p>
              )}
              {preview.proposed.map((item) => (
                <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
                  <input
                    type="radio"
                    name="adaptive-approval-selection"
                    className="mt-1"
                    checked={selected.includes(item.id)}
                    disabled={!preview.approval_available || busy}
                    onChange={(event) => setSelected(event.target.checked ? [item.id] : [])}
                  />
                  <span className="space-y-1 text-sm">
                    <span className="block font-medium">
                      {item.sport} · {item.date}
                    </span>
                    <span className="block">
                      From {item.expected_duration_minutes} min ({item.expected_intensity_zone || "unspecified"}) to{" "}
                      {item.new_duration_minutes} min ({item.new_intensity_zone || "unspecified"})
                    </span>
                    <span className="block text-muted-foreground">{item.reason || item.rationale}</span>
                  </span>
                </label>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={busy || !preview.approval_available || selected.length === 0}
                  onClick={approve}
                >
                  {busy
                    ? "Applying…"
                    : `Approve ${selected.length} selected change${selected.length === 1 ? "" : "s"}`}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setPreview(null);
                    setSelected([]);
                  }}
                >
                  Discard proposals
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}