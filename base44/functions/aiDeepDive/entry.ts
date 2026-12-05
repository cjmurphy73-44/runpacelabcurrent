// Evidence-based owner-only AI interpretation. The browser supplies only athlete_id.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { handleDeepDive } from '../../shared/deepDiveHandler.ts';

export default (req: Request) => handleDeepDive(createClientFromRequest(req), req);
