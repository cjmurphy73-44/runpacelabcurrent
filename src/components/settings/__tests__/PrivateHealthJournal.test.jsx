import React from 'react';
import {describe,it,expect,vi,beforeEach} from 'vitest';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import PrivateHealthJournal from '../PrivateHealthJournal';
const invoke=vi.hoisted(()=>vi.fn());
vi.mock('@/api/base44Client',()=>({base44:{functions:{invoke}}}));
beforeEach(()=>invoke.mockReset());
describe('private journal athlete UI',()=>{
 it('displays explicit consent rather than enabling on page visit',async()=>{
   invoke.mockResolvedValue({data:{available:true,enabled:false,coach_access:false,ai_access:false}});
   render(<PrivateHealthJournal/>);
   expect(await screen.findByText(/Private journal available/)).toBeTruthy();
   const enable=screen.getByRole('button',{name:/Enable private journal/});
   expect(enable.disabled).toBe(true);
   expect(invoke).toHaveBeenCalledWith('athleteHealthJournal',{action:'status'});
   expect(invoke.mock.calls.some(([,body])=>body.action==='enable')).toBe(false);
   fireEvent.click(screen.getByRole('checkbox',{name:/Consent to private menstrual health journal/}));
   expect(enable.disabled).toBe(false);
 });
 it('explains backup limitations and prevents deletion without typed confirmation',async()=>{
   invoke.mockImplementation(async(_name,payload)=>{
     if(payload?.action==='status')return {data:{available:true,enabled:true}};
     if(payload?.action==='list')return {data:{entries:[]}};
     if(payload?.action==='insights')return {data:{state:'self_reported_observations_only',
       recorded_days_last_28d:0,unrecorded_days_last_28d:28,
       explicitly_recorded_period_starts_last_28d:0,energy_median_if_recorded:null}};
     return {data:{}};
   });
   render(<PrivateHealthJournal/>);
   const erase=await screen.findByRole('button',{name:/Remove journal and withdraw consent/i});
   expect(erase.disabled).toBe(true);
   expect(screen.getByText(/recoverable trash, version history or platform backups/i)).toBeTruthy();
   expect(screen.getByText(/No saved entries/)).toBeTruthy();
   expect(invoke.mock.calls.some(([,body])=>body.action==='save')).toBe(false);
   fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i),{target:{value:'DELETE'}});
   await waitFor(()=>expect(erase.disabled).toBe(false));
 });
 it('does not save skipped ratings or an unchecked symptom list as observations', async () => {
   invoke.mockImplementation(async (_name, payload) => {
     if (payload?.action === 'status') return { data: { available: true, enabled: true } };
     if (payload?.action === 'list') return { data: { entries: [] } };
     return { data: {} };
   });
   render(<PrivateHealthJournal />);
   const save = await screen.findByRole('button', { name: /Save private observation/ });
   fireEvent.click(save);
   await waitFor(() => expect(invoke.mock.calls.filter(([, body]) => body?.action === 'save')).toHaveLength(1));
   const [, { entry }] = invoke.mock.calls.find(([, body]) => body?.action === 'save');
   expect(entry).not.toHaveProperty('energy');
   expect(entry).not.toHaveProperty('symptom_severity');
   expect(entry).not.toHaveProperty('symptoms');
   expect(entry).not.toHaveProperty('flow');
 });
 it('does not render raw personal information when status lookup fails',async()=>{
   invoke.mockResolvedValue({data:{error:'Private journal storage unavailable'}});
   render(<PrivateHealthJournal/>);
   expect(await screen.findByText(/Private journal could not be loaded/)).toBeTruthy();
   expect(screen.queryByText(/Private journal storage unavailable/)).toBeNull();
 });
});
