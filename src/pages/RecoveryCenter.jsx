import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import PageShell from "@/components/layout/PageShell";
import SectionHeading from "@/components/layout/SectionHeading";
import RecoveryCenterView from "@/components/RecoveryCenterView";
import { FitnessProvider } from "@/context/FitnessContext";
import { HeartPulse, Loader2 } from "lucide-react";
import {Button} from "@/components/ui/button";
import HelpLink from "@/components/guide/HelpLink";

export default function RecoveryCenter() {
  const [athlete, setAthlete] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed,setLoadFailed]=useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await base44.functions.invoke("fetchAthleteProfile", {});
        setAthlete(res.data?.athlete || null);
      } catch {
        setAthlete(null);
        setLoadFailed(true);
      }
      setLoading(false);
    })();
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-20 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading…
      </div>
    );
  }

  if (loadFailed) return <PageShell maxWidth="max-w-5xl">
    <div role="alert" className="space-y-3 rounded-md border p-4">
      <p>Recovery could not verify your athlete profile. No empty health history has been inferred.</p>
      <Button variant="outline" onClick={()=>window.location.reload()}>Retry</Button>
    </div>
  </PageShell>;

  if (!athlete) {
    return (
      <PageShell maxWidth="max-w-5xl">
        <SectionHeading
          title="Recovery Center"
          description="Log and review your daily recovery metrics, HRV, sleep, resting heart rate and readiness."
          icon={HeartPulse}
        />
        <p className="text-sm text-muted-foreground">Create your athlete profile on the dashboard first, then return here.</p>
      </PageShell>
    );
  }

  return (
    <FitnessProvider athleteId={athlete.id}>
      <PageShell maxWidth="max-w-5xl">
        <SectionHeading
          title="Recovery Center"
          description="Log and review your daily recovery metrics, HRV, sleep, resting heart rate and readiness."
          icon={HeartPulse}
        />
        <RecoveryCenterView athleteId={athlete.id} />
        <Link to="/settings#private-health-journal"
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">
          Private health journal
        </Link>
        <div className="mt-4"><HelpLink section="recovery" label="How recovery data works" /></div>
      </PageShell>
    </FitnessProvider>
  );
}