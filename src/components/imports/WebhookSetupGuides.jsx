import React from "react";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";

export default function WebhookSetupGuides({ webhookUrl, apiKey }) {
  const url = webhookUrl || "https://<your-app>/api/v1/functions/workoutWebhook";
  const jsonShape = `{
  "date": "YYYY-MM-DD",
  "sport": "running",
  "duration_seconds": 3600,
  "distance_km": 8.5,
  "avg_hr": 150,
  "max_hr": 175
}`;

  return (
    <Accordion type="single" collapsible className="w-full">
      <AccordionItem value="health">
        <AccordionTrigger>Health Auto Export (Apple Health)</AccordionTrigger>
        <AccordionContent className="space-y-2 text-sm">
          <p>1. On your iPhone, open Health Auto Export (or an iOS Shortcut that reads Health workout data).</p>
          <p>2. Add an HTTP/Webhook destination: method <code className="font-mono">POST</code>, URL <code className="font-mono">{url}</code>, headers <code className="font-mono">Content-Type: application/json</code> and <code className="font-mono">X-Api-Key: YOUR_API_KEY</code>. Do not add the key to the URL.</p>
          <p>3. Map your workout to this JSON shape:</p>
          <pre className="text-xs bg-muted p-3 rounded overflow-x-auto">{jsonShape}</pre>
          <p>4. Trigger on workout save. Accepted activities are saved to your log and CTL/ATL/TSB recompute automatically.</p>
        </AccordionContent>
      </AccordionItem>

      <AccordionItem value="strava">
        <AccordionTrigger>Strava webhooks</AccordionTrigger>
        <AccordionContent className="space-y-2 text-sm">
          <p>1. Register an app at <code className="font-mono">developers.strava.com</code>; set its Callback domain to this app's domain.</p>
          <p>2. Use the authenticated Strava account connection in Settings. Public unsigned push callbacks are not accepted. Do not use your personal webhook API key as a Strava verification token.</p>
          <p>3. Strava webhook subscriptions require an independently verified server-side protocol; manual and OAuth-based sync remain separate from this personalized endpoint.</p>
          <p className="text-xs text-amber-600">
            Note: Strava webhooks deliver activity references, not full data. For full per-activity import via Strava OAuth (a follow-up), use Strava's GPX/FIT export in the Bulk File Upload tab in the meantime.
          </p>
        </AccordionContent>
      </AccordionItem>

      <AccordionItem value="coros">
        <AccordionTrigger>COROS</AccordionTrigger>
        <AccordionContent className="space-y-2 text-sm">
          <p>1. For fully automated COROS sync, use the "Connect COROS Account" button on the Settings page (OAuth).</p>
          <p>2. For the generic webhook, POST workout summary JSON with the <code className="font-mono">X-Api-Key</code> header (see the Health Auto Export shape above).</p>
          <p>3. Or export <code className="font-mono">.fit</code> files (Profile → Workout → Export Data) and drop them into the Bulk File Upload tab.</p>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}