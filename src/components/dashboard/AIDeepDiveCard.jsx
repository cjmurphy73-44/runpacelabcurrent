import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { useServices } from "@/services/providers/ServiceContext";

export default function AIDeepDiveCard({ athleteId }) {
  const { functionGateway } = useServices();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [verifiedAsOf, setVerifiedAsOf] = useState(null);

  const runAnalysis = async () => {
    if (!athleteId || loading) return;
    setLoading(true);
    setError("");
    setReport(null);
    setVerifiedAsOf(null);
    try {
      const response = await functionGateway.invoke('aiDeepDive', { athlete_id: athleteId });
      if (response?.data?.success !== true ||
          response?.data?.source !== 'server_verified_observations' ||
          typeof response?.data?.result !== 'string') {
        throw new Error('Analysis could not be verified.');
      }
      setReport(response.data.result);
      setVerifiedAsOf(response.data.as_of || null);
    } catch (cause) {
      setError(cause?.response?.data?.error || cause?.message || 'Deep Dive is temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <Sparkles className="w-4 h-4 text-primary" />
        <CardTitle className="text-sm font-heading">AI Deep-Dive Analysis</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">Uses your verified workout history and dated observations. No private health journal or coach messages are sent to the model. Advice is explanatory, not a plan change.</p>
        <Button onClick={runAnalysis} disabled={loading || !athleteId} className="w-full">
          {loading ? "Analyzing..." : "Run Deep-Dive Analysis"}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {report && (
          <div role="status" className="prose prose-sm dark:prose-invert max-w-none text-sm">
            {verifiedAsOf && <p className="text-xs text-muted-foreground">Training observations as of {verifiedAsOf}</p>}
            <ReactMarkdown>{report}</ReactMarkdown>
          </div>
        )}
      </CardContent>
    </Card>
  );
}