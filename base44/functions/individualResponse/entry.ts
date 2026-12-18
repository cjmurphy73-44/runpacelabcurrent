// base44/functions/individualResponse/entry.ts
// HTTP entrypoint for the personal training-response assessment. The handler
// itself lives in base44/shared/individualResponseHandler.ts so its scoped reads
// and reuse rule can be tested without an SDK runtime.

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { handleIndividualResponse } from '../../shared/individualResponseHandler.ts';

export default async function (req: Request) {
  const base44 = createClientFromRequest(req);
  return handleIndividualResponse(base44, req);
}