import {
    createContext,
    useCallback,
    useContext,
    useMemo,
    useState,
    type ReactNode,
} from 'react';
import { TermsDialog } from './TermsDialog';

interface TermsContextValue {
    /** Opens the shared Terms & Conditions dialog. */
    openTerms: () => void;
}

const TermsContext = createContext<TermsContextValue | null>(null);

/**
 * Owns the single Terms & Conditions dialog for the whole app, so the landing
 * page and the registration form open the same rendered document.
 */
export function TermsProvider({ children }: { children: ReactNode }) {
    const [open, setOpen] = useState(false);
    const openTerms = useCallback(() => setOpen(true), []);
    const closeTerms = useCallback(() => setOpen(false), []);

    const value = useMemo<TermsContextValue>(
        () => ({ openTerms }),
        [openTerms],
    );

    return (
        <TermsContext.Provider value={value}>
            {children}
            <TermsDialog open={open} onClose={closeTerms} />
        </TermsContext.Provider>
    );
}

export function useTerms(): TermsContextValue {
    const ctx = useContext(TermsContext);
    if (!ctx) throw new Error('useTerms must be used inside <TermsProvider>');
    return ctx;
}
