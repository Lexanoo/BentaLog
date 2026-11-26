/* Connection settings. These values are public by design (every visitor's browser receives them); the database rules in
   supabase/schema.sql protect the data. Format: js/config.example.js. NEVER put Supabase's service_role or secret key here. */
window.BENTALOG_CONFIG = {
  // Firebase: sign-in only
  firebase: {
    apiKey: 'AIzaSyD0KZR4UjZga5iRYL5aroGqZpKaDJpuWws',
    authDomain: 'bentalog-c934e.firebaseapp.com',
    projectId: 'bentalog-c934e',
    appId: '1:354052392606:web:beebc48bfcc9f60f7f5d8f',
  },

  // Supabase: data, photos and live updates
  supabaseUrl: 'https://lasopboalxjnahjldjjx.supabase.co',
  supabaseAnonKey: 'sb_publishable_WKAGWadVVE0jr_dVg9dzHA_r4UsE10r',

  salesDays: 180,
};
