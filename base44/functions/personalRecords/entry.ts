import { createClientFromRequest } from 'npm:@base44/sdk@0.8.63';
import { handlePersonalRecords } from '../../shared/personalRecords.ts';

Deno.serve((request: Request) =>
  handlePersonalRecords(createClientFromRequest(request), request)
);
