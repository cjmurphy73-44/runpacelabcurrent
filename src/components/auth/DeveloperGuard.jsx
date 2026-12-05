import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';

// Visual navigation guard only. Every privileged backend action must still
// enforce its own admin authorization and entity ownership checks.
export default function DeveloperGuard({ children }) {
  const { user, authChecked } = useAuth();
  if (!authChecked) return null;
  if (user?.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}
