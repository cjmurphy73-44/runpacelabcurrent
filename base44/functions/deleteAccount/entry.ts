import { createClientFromRequest } from 'npm:@base44/sdk@0.8.49';
import { handleAccountDeletion } from '../../shared/accountDeletionHandler.ts';
Deno.serve((req: Request)=>handleAccountDeletion(createClientFromRequest(req),req));
