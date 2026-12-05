import { describe, expect, it } from 'vitest';
import { verifiedAppOrigin } from '../../../base44/shared/verifiedAppOrigin';
describe('OAuth callback return destination',()=>{
  it('accepts the exact public TrainPaceLab host and Base44 production host',()=>{
    expect(verifiedAppOrigin('https://trainpacelab.com/anything','https://trainpacelab.base44.app'))
      .toBe('https://trainpacelab.com');
    expect(verifiedAppOrigin('https://trainpacelab.base44.app/functions/corosSync',null))
      .toBe('https://trainpacelab.base44.app');
  });
  it('rejects HTML attribute injection, lookalikes and foreign origins',()=>{
    const fallback='https://trainpacelab.base44.app/functions/garminSync';
    for(const attack of [
      'https://evil.example','https://trainpacelab.com.evil.example',
      'https://trainpacelab.com" onclick="evil()',
      'http://trainpacelab.com','https://trainpacelab.com@evil.example',
      'javascript:alert(1)','https://evil.example/#trainpacelab.com',
    ]) expect(verifiedAppOrigin(attack,fallback)).toBe('https://trainpacelab.base44.app');
  });
  it('never reflects malformed registered redirect origins',()=>{
    expect(verifiedAppOrigin('https://malicious.example','https://wrong.example'))
      .toBe('https://trainpacelab.com');
  });
});