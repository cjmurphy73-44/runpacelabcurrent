// Athlete-reviewed coaching proposals only. Legacy direct-write adjustments are retired.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { handleMicroadjustment } from '../../shared/microadjustmentHandler.ts';

Deno.serve((req: Request) => handleMicroadjustment(createClientFromRequest(req), req, { allowWrites: false }));
