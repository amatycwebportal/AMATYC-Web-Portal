import { describe, expect, test } from 'vitest';
import { describeInviteApiError } from '../inviteUserErrors';

describe('describeInviteApiError', () => {
  test('says a new invitation can be sent after the current one expires', () => {
    expect(describeInviteApiError('A pending invitation already exists for this email.', 409)).toBe(
      'An invitation for this address is still active. You can send a new one after it expires.'
    );
  });
});
