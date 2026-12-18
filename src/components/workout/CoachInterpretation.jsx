import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { presentCoachInterpretation } from "@/lib/coachInterpretation";
import { AlertCircle, CheckCircle2, Info, RotateCw, Sparkles } from "lucide-react";

const INTENSITY = {
  easy: { label: "Easy", chip: "bg-emerald-100 text-emerald-700 border-emerald-300", ring: "border-l-emerald-500" },
  moderate: { label: "Moderate", chip: "bg-amber-100 text-amber-700 border-amber-300", ring: "border-l-amber-500" },
  hard: { label: "Hard", chip: "bg-orange-100 text-orange-700 border-orange-300", ring: "border-l-orange-500" },
  very_hard: { label: "Very hard", chip: "bg-rose-100 text-rose-700 border-rose-300", ring: "border-l-rose-500" },
};

const SAFETY = "Every next step cites the session evidence it follows from. Observations are recorded measurements; inferences are judgements drawn from them. This is not a diagnosis, and one session cannot establish adaptation.";

function Bullets({ title, icon: Icon, items }) {
  if (!items.length) return null;
  return (
    <div className="space-y-2">
      <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{title}
      </h4>
      <ul className="space-y-1.5">
        {items.map((item, index) => (
          <li key={index} className="flex gap-2 text-sm leading-relaxed text-muted-foreground">
            <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function CoachInterpretation({
  feedback, loading = false, retrying = false, readOnly = false,
  error = "", usesEarlierData = false, onRetry,
}) {
  const model = presentCoachInterpretation(feedback);
  const intensity = feedback?.intensity ? INTENSITY[feedback.intensity] : null;
  const failed = model.state === "failed";

  return (
    <Card className={`border-l-4 ${failed ? "border-l-rose-400" : intensity ? intensity.ring : "border-l-transparent"}`}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Coach reading of this session</CardTitle>
        {failed ? (
          <Badge variant="outline" className="bg-rose-50 text-rose-600 border-rose-200">Retry needed</Badge>
        ) : intensity ? (
          <Badge variant="outline" className={intensity.chip}>{intensity.label} intensity</Badge>
        ) : feedback ? (
          <Badge variant="outline">Pending</Badge>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        {usesEarlierData && !failed && !readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-muted-foreground">This reading predates the attached recording.</p>
            <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
              {retrying ? "Generating…" : "Refresh coach reading"}
            </Button>
          </div>
        )}

        {model.state === "structured" && (
          <>
            {model.verdict && <p className="text-sm font-medium leading-relaxed">{model.verdict}</p>}
            <Bullets title="What went well" icon={CheckCircle2} items={model.wentWell} />
            <Bullets title="Deserves attention" icon={AlertCircle} items={model.attention} />
            {model.nextSteps.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Next steps</h4>
                <ul className="space-y-2">
                  {model.nextSteps.map((step, index) => (
                    <li key={index} className="rounded-md border border-border p-3">
                      <p className="text-sm font-medium leading-relaxed">{step.action}</p>
                      {step.basis && <p className="mt-1 text-xs text-muted-foreground">Basis: {step.basis}</p>}
                      {step.kind === "inference" && (
                        <span className="mt-2 inline-flex rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          Inference
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{SAFETY}</span>
            </p>
          </>
        )}

        {model.state === "legacy" && (
          <>
            <p className="text-sm leading-relaxed">{model.text}</p>
            {model.highlights.length > 0 && (
              <ul className="space-y-1.5">
                {model.highlights.map((item, index) => (
                  <li key={index} className="flex gap-2 text-sm text-muted-foreground">
                    <span className="mt-1.5 inline-block h-1.5 w-1.5 rounded-full bg-muted-foreground" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {failed && (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-rose-600">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{model.message}</span>
            </p>
            <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying || readOnly} className="gap-1.5">
              <RotateCw className={`h-3.5 w-3.5 ${retrying ? "animate-spin" : ""}`} />
              {retrying ? "Retrying…" : "Retry"}
            </Button>
          </div>
        )}

        {model.state === "empty" && (loading ? (
          <p role="status" className="text-sm text-muted-foreground">Checking for a coach reading…</p>
        ) : (
          <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying || readOnly} className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            {retrying ? "Generating…" : "Generate coach reading"}
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}