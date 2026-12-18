/**
 * Default configuration. User settings in config.json are deep-merged over these values.
 * Credentials and tokens never belong here; they live in the macOS Keychain.
 * @type {Readonly<object>}
 */
export const DEFAULT_CONFIG = Object.freeze({
  spreadsheet: {
    fontFamily:        'Roboto Mono',
    fontSize:          10,
    frozenRows:        1,
    cropToData:        true,
    autoResizeColumns: true,
    alternatingColors: {
      enabled:         true,
      headerColor:     '#E0E0E0',
      firstBandColor:  '#FFFFFF',
      secondBandColor: '#F5F5F5',
    },
  },
  import: {
    valueInputOption:       'RAW',
    preserveLeadingZeros:   true,
    preserveIdentifiers:    true,
    inferDataTypes:         false,
    duplicateWindowMinutes: 10,
  },
  drive: {
    destinationFolderId: null,
  },
  macos: {
    downloadsDirectory: '~/Downloads',
    browser:            'Google Chrome',
    openAfterImport:    true,
  },
});
