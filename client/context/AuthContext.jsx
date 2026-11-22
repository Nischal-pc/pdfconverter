'use client';
import { createContext, useContext } from 'react';

/**
 * PdfFlow runs entirely in the browser. There are no accounts and no server: files,
 * results and history stay on this device. The context is kept so existing pages
 * still render, and sign-in / sign-up explain why they are unavailable.
 */
const AuthContext = createContext(null);

const DISABLED =
  'Accounts are turned off. PdfFlow keeps your files and history in this browser only, so nothing needs a sign-in.';

export function AuthProvider({ children }) {
  const value = {
    user: null,
    loading: false,
    login: async () => {
      throw new Error(DISABLED);
    },
    register: async () => {
      throw new Error(DISABLED);
    },
    logout: () => {},
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
