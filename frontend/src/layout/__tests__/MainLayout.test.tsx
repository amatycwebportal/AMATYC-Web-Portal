// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User, UserRole } from '@shared/types';
import MainLayout from '../MainLayout';

const fetchUserState: { user: User | null } = { user: null };

vi.mock('../../utils/hooks/auth/useFetchUser', () => ({
  useFetchUser: () => ({
    user: fetchUserState.user,
    isLoadingUser: false,
    hasUserError: false,
  }),
}));

vi.mock('../../utils/hooks/auth/useLogout', () => ({
  useLogout: () => ({ executeLogout: vi.fn() }),
}));

const createUser = (role: UserRole, institutionId?: string): User => ({
  id: 'user-1',
  googleId: 'google-1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  role,
  institutionId,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
});

const renderLayout = () =>
  render(
    <MemoryRouter>
      <MainLayout />
    </MemoryRouter>
  );

const unaffiliatedBanner = /signed in without an institution or role/i;

describe('MainLayout unaffiliated banner', () => {
  beforeEach(() => {
    fetchUserState.user = null;
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the banner when a signed-in user has no institution', () => {
    fetchUserState.user = createUser('USER');
    renderLayout();
    expect(screen.getByText(unaffiliatedBanner)).toBeTruthy();
  });

  it('hides the banner for an administrator without an institution', () => {
    fetchUserState.user = createUser('PROJECT_LEAD');
    renderLayout();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides the banner when the user belongs to an institution', () => {
    fetchUserState.user = createUser('USER', 'institution-1');
    renderLayout();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
