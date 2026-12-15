import { createTheme } from '@mui/material/styles';

export const haulcastTheme = createTheme({
  palette: {
    mode: 'dark',
    primary: {
      main: '#2dd4bf',
      dark: '#14b8a6',
      contrastText: '#042f2e',
    },
    secondary: {
      main: '#f97316',
    },
    error: {
      main: '#ef4444',
    },
    warning: {
      main: '#f59e0b',
    },
    success: {
      main: '#10b981',
    },
    background: {
      default: '#080d12',
      paper: '#0d141c',
    },
    divider: '#223040',
    text: {
      primary: '#f1f5f9',
      secondary: '#94a3b8',
    },
  },
  shape: {
    borderRadius: 10,
  },
  typography: {
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    h6: {
      fontFamily: "'Space Grotesk', 'Inter', sans-serif",
      fontWeight: 700,
    },
    button: {
      textTransform: 'none',
      fontWeight: 600,
    },
  },
  components: {
    MuiDialog: {
      styleOverrides: {
        paper: {
          backgroundImage: 'none',
          backgroundColor: '#0d141c',
          border: '1px solid #223040',
          borderRadius: 14,
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 9,
          fontSize: '0.8125rem',
        },
      },
    },
    MuiToggleButtonGroup: {
      styleOverrides: {
        root: {
          backgroundColor: '#131d28',
          border: '1px solid #223040',
          borderRadius: 9,
          padding: 3,
          gap: 3,
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          border: 0,
          borderRadius: '6px !important',
          color: '#94a3b8',
          fontSize: '0.75rem',
          fontWeight: 600,
          padding: '5px 10px',
          '&.Mui-selected': {
            backgroundColor: '#192634',
            color: '#2dd4bf',
            '&:hover': {
              backgroundColor: '#1f2f40',
            },
          },
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: {
          minHeight: 38,
          backgroundColor: '#131d28',
          border: '1px solid #223040',
          borderRadius: 10,
          padding: 4,
        },
        indicator: {
          display: 'none',
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          minHeight: 30,
          borderRadius: 7,
          color: '#94a3b8',
          fontSize: '0.8125rem',
          fontWeight: 600,
          padding: '6px 10px',
          '&.Mui-selected': {
            backgroundColor: '#192634',
            color: '#f1f5f9',
            boxShadow: 'inset 0 0 0 1px rgba(45, 212, 191, 0.35)',
          },
        },
      },
    },
    MuiSlider: {
      styleOverrides: {
        root: {
          color: '#2dd4bf',
          height: 5,
          padding: '10px 0',
        },
        thumb: {
          width: 14,
          height: 14,
          '&:hover, &.Mui-focusVisible': {
            boxShadow: '0 0 0 6px rgba(45, 212, 191, 0.2)',
          },
        },
        rail: {
          backgroundColor: '#223040',
          opacity: 1,
        },
      },
    },
  },
});
