import { base44 } from '@/api/base44Client';
import { 
  WorkoutSessionRepository, 
  DailyMetricsRepository, 
  TrainingPlanRepository, 
  AthleteProfileRepository, 
  SubscriptionRepository,
  CoachMessageRepository,
  TrainingPlanSessionRepository
} from '../../contracts/repositories';
import { BackendFunctionGateway } from '../../contracts/gateway';
import { AuthService } from '../../contracts/auth';
import { IntegrationsService, ConnectorGateway } from '../../contracts/integrations';

function verifiedEntityRows(response: any, entityName: string, filters: Record<string,any> = {}) {
  const rows=Array.isArray(response)?response:response?.data;
  if(!Array.isArray(rows))throw new Error(`${entityName} source response unavailable`);
  // The provider enforces RLS, but also reject foreign or malformed rows
  // defensively. Never treat a failed owner-scoped query as empty history.
  for(const row of rows){
    if(!row || typeof row!=='object')throw new Error(`${entityName} source row unavailable`);
    for(const [key,expected] of Object.entries(filters)){
      if(expected !== null && typeof expected!=='object' && row[key]!==expected)
        throw new Error(`${entityName} filtered response inconsistent`);
    }
  }
  return rows;
}
function createEntityRepo(entityName: string) {
  const entity = base44.entities[entityName];
  return {
    async list(filters = {}) {
      if (!entity) throw new Error(`${entityName} source unavailable`);
      // A default-sized list is not an exhaustive filtered history. Delegate
      // filtered reads to the server instead of locally filtering one page.
      if(filters && Object.keys(filters).length>0)
        return this.filter(filters);
      return verifiedEntityRows(await entity.list(),entityName);
    },
    async filter(filters = {}, sort?: string, limit?: number) {
      if (!entity || typeof entity.filter!=='function')
        throw new Error(`${entityName} filtered source unavailable`);
      const response=await entity.filter(filters,sort,limit);
      return verifiedEntityRows(response,entityName,filters);
    },
    async get(id: string) {
      if (!entity) return null;
      const res = await entity.get(id);
      return (res as any)?.data || res || null;
    },
    async create(data: any) {
      if (!entity) throw new Error(`Entity ${entityName} not found`);
      const res = await entity.create(data);
      return (res as any)?.data || res;
    },
    async update(id: string, data: any) {
      if (!entity) throw new Error(`Entity ${entityName} not found`);
      const res = await entity.update(id, data);
      return (res as any)?.data || res;
    },
    async delete(id: string) {
      if (!entity) throw new Error(`Entity ${entityName} not found`);
      await entity.delete(id);
      return true;
    },
    subscribe(callback: (payload: any) => void) {
      if (entity && typeof entity.subscribe === 'function') {
        return entity.subscribe(callback);
      }
      return () => {};
    }
  };
}

export const base44WorkoutSessionRepo: WorkoutSessionRepository = {
  ...createEntityRepo('WorkoutSession'),
  async bulkCreate(items: any[]) {
    const entity = base44.entities['WorkoutSession'];
    if (entity && typeof entity.bulkCreate === 'function') {
      const res = await entity.bulkCreate(items);
      return (res as any)?.data || res;
    }
    return Promise.all(items.map(item => entity.create(item)));
  },
  async updateMany(ids: string[], dataArray: any[]) {
    const entity = base44.entities['WorkoutSession'];
    // SDK updateMany(query, $set) is for "one change to all matches", not per-record
    // patches. Per-record different updates use bulkUpdate([{id, ...patch}]).
    if (entity && typeof entity.bulkUpdate === 'function') {
      const updates = ids.map((id, i) => ({ id, ...(dataArray[i] || dataArray[0] || {}) }));
      const res = await entity.bulkUpdate(updates);
      return (res as any)?.data || res;
    }
    return Promise.all(ids.map((id, index) => entity.update(id, dataArray[index] || dataArray[0])));
  },
  async deleteMany(ids: string[]) {
    const entity = base44.entities['WorkoutSession'];
    // SDK deleteMany(query) expects a filter, not an ids array. Wrap ids as an
    // $in query so the right records are removed server-side.
    if (entity && typeof entity.deleteMany === 'function') {
      await entity.deleteMany({ id: { $in: ids } });
      return true;
    }
    await Promise.all(ids.map(id => entity.delete(id)));
    return true;
  }
};

export const base44DailyMetricsRepo: DailyMetricsRepository = createEntityRepo('DailyMetrics');
export const base44TrainingPlanRepo: TrainingPlanRepository = createEntityRepo('TrainingPlan');
export const base44AthleteProfileRepo: AthleteProfileRepository = createEntityRepo('AthleteProfile');
export const base44SubscriptionRepo: SubscriptionRepository = createEntityRepo('Subscription');
export const base44CoachMessageRepo: CoachMessageRepository = createEntityRepo('CoachMessage');
export const base44TrainingPlanSessionRepo: TrainingPlanSessionRepository = createEntityRepo('TrainingPlanSession');

export const base44FunctionGateway: BackendFunctionGateway = {
  async invoke(functionName: string, payload = {}) {
    if (base44.functions && typeof base44.functions.invoke === 'function') {
      return base44.functions.invoke(functionName, payload);
    }
    throw new Error('Base44 functions SDK not available');
  },
  async generateTrainingPlan(payload) {
    return this.invoke('generateTrainingPlan', payload);
  },
  async ingestWorkoutFile(payload) {
    return this.invoke('ingestWorkoutFile', payload);
  },
  async corosSync(payload) {
    return this.invoke('corosSync', payload);
  }
};

export const base44AuthService: AuthService = {
  async me() {
    if (base44.auth && typeof base44.auth.me === 'function') {
      return (base44.auth as any).me();
    }
    return null;
  },
  async isAuthenticated() {
    try {
      const user = await this.me();
      return !!user;
    } catch {
      return false;
    }
  },
  async loginViaEmailPassword(credentials) {
    if (base44.auth && typeof base44.auth.loginViaEmailPassword === 'function') {
      return (base44.auth as any).loginViaEmailPassword(credentials.email, credentials.password);
    }
    throw new Error('Auth loginViaEmailPassword not supported by SDK');
  },
  async loginWithProvider(provider, fromUrl) {
    if (base44.auth && typeof base44.auth.loginWithProvider === 'function') {
      return (base44.auth as any).loginWithProvider(provider, fromUrl);
    }
    throw new Error('Auth loginWithProvider not supported by SDK');
  },
  async logout(redirectUrl?: string) {
    if (base44.auth && typeof base44.auth.logout === 'function') {
      return (base44.auth as any).logout(redirectUrl);
    }
  },
  async register(credentials: Record<string, any>): Promise<any> {
    if (base44.auth && typeof base44.auth.register === 'function') {
      return (base44.auth as any).register(credentials);
    }
    throw new Error('register not supported');
  },
  async redirectToLogin(nextUrl?: string) {
    if (base44.auth && typeof base44.auth.redirectToLogin === 'function') {
      return (base44.auth as any).redirectToLogin(nextUrl || (typeof window !== 'undefined' ? window.location.href : '/'));
    }
    throw new Error('Auth redirectToLogin not supported by SDK');
  },
  async getAppPublicSettings(_appId?: string) {
    if (base44.app && typeof base44.app.getPublicSettings === 'function') {
      return base44.app.getPublicSettings();
    }
    return { id: _appId || '', public_settings: 'public_without_login' };
  },
  async updateMe(data: Record<string, any>) {
    if (base44.auth && typeof base44.auth.updateMe === 'function') {
      return (base44.auth as any).updateMe(data);
    }
    throw new Error('Auth updateMe not supported by SDK');
  },
  async verifyOtp(payload) {
    if (base44.auth && typeof base44.auth.verifyOtp === 'function') {
      return (base44.auth as any).verifyOtp(payload);
    }
    throw new Error('Auth verifyOtp not supported by SDK');
  },
  async resendOtp(email) {
    if (base44.auth && typeof base44.auth.resendOtp === 'function') {
      return (base44.auth as any).resendOtp(email);
    }
    throw new Error('Auth resendOtp not supported by SDK');
  },

  async resetPasswordRequest(email) {
    if (base44.auth && typeof base44.auth.resetPasswordRequest === 'function') {
      return (base44.auth as any).resetPasswordRequest(email);
    }
    throw new Error('Auth resetPasswordRequest not supported by SDK');
  },
  async resetPassword(payload) {
    if (base44.auth && typeof base44.auth.resetPassword === 'function') {
      return (base44.auth as any).resetPassword(payload);
    }
    throw new Error('Auth resetPassword not supported by SDK');
  },
  async inviteUser(payload) {
    if (base44.auth && typeof base44.auth.inviteUser === 'function') {
      return (base44.auth as any).inviteUser(payload.email, payload.role);
    }
    throw new Error('Auth inviteUser not supported by SDK');
  }
};

// No invokeLLM here by design: a client-callable model call bypasses entitlement and
// rate limits. AI work goes through the protected backend functions instead.
export const base44IntegrationsService: IntegrationsService = {
  async uploadPublicFile(file, options) {
    if ((base44.integrations?.Core as any)?.UploadPublicFile) {
      return (base44.integrations.Core as any).UploadPublicFile(file, options);
    }
    throw new Error('UploadPublicFile not available');
  },
  async uploadPrivateFile(file, options) {
    if ((base44.integrations?.Core as any)?.UploadPrivateFile) {
      return (base44.integrations.Core as any).UploadPrivateFile(file, options);
    }
    throw new Error('UploadPrivateFile not available');
  },
  async generateImage(payload) {
    if ((base44.integrations?.Core as any)?.GenerateImage) {
      return (base44.integrations.Core as any).GenerateImage(payload as any);
    }
    throw new Error('GenerateImage not available');
  },
  async generateSpeech(payload) {
    if ((base44.integrations?.Core as any)?.GenerateSpeech) {
      return (base44.integrations.Core as any).GenerateSpeech(payload);
    }
    throw new Error('GenerateSpeech not available');
  },
  async sendEmail(payload) {
    if ((base44.integrations?.Core as any)?.SendEmail) {
      return (base44.integrations.Core as any).SendEmail(payload as any);
    }
    throw new Error('SendEmail not available');
  },
  async createFileSignedUrl(payload) {
    if ((base44.integrations?.Core as any)?.CreateFileSignedUrl) {
      return (base44.integrations.Core as any).CreateFileSignedUrl(payload as any);
    }
    throw new Error('CreateFileSignedUrl not available');
  },
  async extractDataFromUploadedFile(payload) {
    if ((base44.integrations?.Core as any)?.ExtractDataFromUploadedFile) {
      return (base44.integrations.Core as any).ExtractDataFromUploadedFile(payload as any);
    }
    throw new Error('ExtractDataFromUploadedFile not available');
  }
};

export const base44ConnectorGateway: ConnectorGateway = {
  async airtable(action, payload) {
    if ((base44.connectors as any)?.Airtable) {
      return (base44.connectors as any).Airtable(action, payload);
    }
    throw new Error('Airtable connector not available');
  },
  async github(action, payload) {
    if ((base44.connectors as any)?.Github) {
      return (base44.connectors as any).Github(action, payload);
    }
    throw new Error('GitHub connector not available');
  }
};