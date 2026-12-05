import React from "react";
import { useSearchParams } from "react-router-dom";
import moment from "moment";
import { Button } from "@/components/ui/button";
import PageShell from "@/components/layout/PageShell";
import { useAthlete } from "@/hooks/useAthlete";
import TrainingCalendar from "@/components/dashboard/TrainingCalendar";
import { CalendarRange } from "lucide-react";

export default function Calendar() {
  const { accountId, athlete, loading, error, refetch } = useAthlete();
  const [searchParams, setSearchParams] = useSearchParams();
  const date = searchParams.get("date");
  const today = moment().format("YYYY-MM-DD");
  const startDate = moment(date, "YYYY-MM-DD", true).isValid() ? date : today;

  if (loading) {
    return <div className="text-center py-20 text-muted-foreground">Loading…</div>;
  }
  if (error) {
    return <div className="space-y-3 py-12 text-center">
      <p role="status">Your athlete profile could not be loaded.</p>
      <Button variant="outline" onClick={() => void refetch()}>Retry</Button>
    </div>;
  }
  if (!athlete) {
    return <div className="text-center py-20 text-muted-foreground">Set up your athlete profile to view your calendar.</div>;
  }

  return (
    <PageShell
      title="Training Calendar"
      icon={CalendarRange}
      maxWidth="max-w-6xl"
    >
      <TrainingCalendar accountId={accountId} athleteId={athlete.id} currentTsb={athlete.current_tsb} startDate={startDate}
        onChangeWeek={(nextDate) => setSearchParams(nextDate === today ? {} : { date: nextDate })} />
    </PageShell>
  );
}
