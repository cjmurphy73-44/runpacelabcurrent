import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { handleCoachBriefing } from '../../shared/dashboardBriefingHandler.ts';

export default (req: Request) => handleCoachBriefing(createClientFromRequest(req), req);
