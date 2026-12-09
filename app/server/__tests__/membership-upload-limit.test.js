import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MEMBERSHIP_BENEFITS, effectiveMembership, loadBenefits, saveBenefits } from '../services/membership-service.js';
import { applyPaymentBenefits } from '../services/subscription-payment-service.js';

const directories = [];
const fixture = () => { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'walangx-plan-upload-')); directories.push(directory); return directory; };
afterEach(() => { for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });
const benefits = () => { const value = structuredClone(DEFAULT_MEMBERSHIP_BENEFITS); value.tiers.free.maxUploadMb = 6; value.tiers.member.maxUploadMb = 6; return value; };
const active = planId => ({ id: 'upload-fixture', roles: ['user', 'member'], membership: { tier: 'member', status: 'active', planId, expiresAt: '2099-01-01T00:00:00.000Z' } });

describe('membership image size by subscription plan', () => {
  it.each([['member_trial', 6], ['member_basic', 6], ['member_pro', 12], ['member_ultra', 24]])('resolves existing and newly paid %s users to %iMB', (planId, limit) => {
    expect(effectiveMembership(active(planId), benefits()).maxUploadMb).toBe(limit);
    let user = { id: 'payment-fixture', roles: ['user'] };
    const store = { findById: () => structuredClone(user), update: (_id, changes) => (user = { ...user, ...changes }) };
    applyPaymentBenefits(fixture(), { id: 'payment-' + planId, userId: user.id, skuId: planId, productName: planId, grant: { membershipDays: 31 } }, store);
    expect(effectiveMembership(user, benefits()).maxUploadMb).toBe(limit);
  });

  it.each(['expired', 'disabled', 'inactive', 'cancelled'])('does not retain the professional limit for a %s membership', status => {
    const user = active('member_ultra'); user.membership.status = status;
    expect(effectiveMembership(user, benefits()).maxUploadMb).toBe(6);
  });

  it('falls back to 6MB after expiry even if member roles remain', () => {
    const user = active('member_ultra'); user.membership.expiresAt = '2000-01-01T00:00:00.000Z';
    expect(effectiveMembership(user, benefits()).maxUploadMb).toBe(6);
  });

  it('uses the shared fallback for legacy and unknown plan users', () => {
    expect(effectiveMembership(active('custom_unknown'), benefits()).maxUploadMb).toBe(6);
    expect(effectiveMembership({ roles: ['member'] }, benefits()).maxUploadMb).toBe(6);
    expect(effectiveMembership({ roles: ['user'] }, benefits()).maxUploadMb).toBe(6);
  });

  it('persists plan changes through the existing benefit save/load path', () => {
    const directory = fixture(), value = benefits(); value.planUploadMb.member_pro = 18;
    const saved = saveBenefits(directory, value); const reloaded = loadBenefits(directory);
    expect(reloaded).toEqual(saved); expect(effectiveMembership(active('member_pro'), reloaded).maxUploadMb).toBe(18);
    expect(effectiveMembership(active('member_ultra'), reloaded).maxUploadMb).toBe(24);
  });
});
