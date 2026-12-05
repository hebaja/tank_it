import {
    adjectives,
    animals,
    colors,
    uniqueNamesGenerator,
} from 'unique-names-generator';

/** Leaves room for the backend's `_xxxxxx` de-duplication suffix (max 32). */
const MAX_LENGTH = 24;

/**
 * Suggests a fun guest username such as `brave_red_otter`. The backend
 * sanitizes it and appends a suffix when the name is already taken, so the
 * final username is whatever POST /api/auth/guest returns.
 */
export function generateGuestName(): string {
    for (let attempt = 0; attempt < 10; attempt++) {
        const name = uniqueNamesGenerator({
            dictionaries: [adjectives, colors, animals],
            separator: '_',
            length: 3,
            style: 'lowerCase',
        });
        if (name.length <= MAX_LENGTH) return name;
    }
    return uniqueNamesGenerator({
        dictionaries: [adjectives, animals],
        separator: '_',
        length: 2,
        style: 'lowerCase',
    }).slice(0, MAX_LENGTH);
}
