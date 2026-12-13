// All symbols are decorative. The enclosing control supplies its accessible name.
const paths = {
    gym: 'M2 10v4m3-7v10M8 5v14m0-7h8m0-7v14m3-12v10m3-7v4',
    run: 'M3 9l2-4c2 3 4 4 7 3l4 4c1 1 4 1 5 3l1 3c-6 2-13 0-19-1-2-.5-2-2-1-5z M2 14c6 1 13 4 19 2 M12 9l-2 2m5 0-2 2',
    next: 'M9 6l6 6-6 6',
    swap: 'M4 8h15l-4-4m5 12H5l4 4',
    skip: 'M5 5l10 7-10 7zM19 5v14',
    restore: 'M4 5v6h6M4 11a8 8 0 1 1 2 7',
    close: 'M6 6l12 12M6 18L18 6',
    tune: 'M3 7h5m4 0h9M3 17h11m4 0h3M8 4v6m8 4v6',
    check: 'M5 12l5 5L20 7'
};

export function icon(name, direction = '') {
    return `<svg class="ui-icon icon-${name} ${direction}" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
}
