import { createClientFromRequest } from 'npm:@base44/sdk@0.8.63';
import { handleMicroadjustment } from '../../shared/microadjustmentHandler.ts';

Deno.serve((req: Request) => handleMicroadjustment(createClientFromRequest(req), req));
