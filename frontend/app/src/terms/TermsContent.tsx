import Box from '@mui/material/Box';
import Markdown from 'react-markdown';
import termsMarkdown from '../../../../docs/terms-and-conditions.md?raw';

/**
 * Renders the repository's Terms & Conditions document in the SPA. The raw
 * markdown is bundled at build time, so the dialog always shows the same text
 * as `docs/terms-and-conditions.md` — no separate copy to drift out of date.
 */
export function TermsContent() {
    return (
        <Box
            sx={{
                '& h1': {
                    typography: 'h5',
                    fontWeight: 700,
                    mt: 0,
                    mb: 1.5,
                },
                '& h2': {
                    typography: 'h6',
                    fontWeight: 700,
                    mt: 2.5,
                    mb: 1,
                },
                '& p': {
                    typography: 'body2',
                    color: 'text.secondary',
                    lineHeight: 1.7,
                    my: 1,
                },
                '& ul': { pl: 3, my: 1 },
                '& li': {
                    typography: 'body2',
                    color: 'text.secondary',
                    lineHeight: 1.7,
                    mb: 0.5,
                },
                '& strong': { color: 'text.primary' },
                '& a': { color: 'primary.main' },
                '& code': {
                    fontFamily: 'monospace',
                    fontSize: '0.85em',
                    bgcolor: 'action.hover',
                    px: 0.5,
                    py: 0.25,
                    borderRadius: 0.5,
                },
            }}
        >
            <Markdown>{termsMarkdown}</Markdown>
        </Box>
    );
}
