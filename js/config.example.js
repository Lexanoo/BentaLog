/* Connection settings. Copy this file to js/config.js and fill it in (README → Set up).
   Sign-in: Firebase Authentication (free Spark plan). Data, photos and live updates: Supabase (free plan).
   These values identify the projects and are meant for browsers; the rules in supabase/schema.sql protect the data.
   Never put Supabase's service_role key here. js/config.js is committed so hosted copies (Vercel, Netlify, GitHub Pages) get it. */
window.BENTALOG_CONFIG = {
  // Firebase console -> Project settings -> General -> Your apps -> Web app -> firebaseConfig (only sign-in is used)
  firebase: {
    apiKey: '',
    authDomain: '',          // e.g. 'your-project.firebaseapp.com'
    projectId: '',           // must match firebase_project() in supabase/schema.sql
    appId: '',
  },

  // Supabase dashboard -> Project Settings -> API: Project URL and the publishable (anon) key
  supabaseUrl: '',           // e.g. 'https://abcdefghijklm.supabase.co'
  supabaseAnonKey: '',       // sb_publishable_… (or the older "anon public" key, eyJ…)

  // How many days of sales to load when the app opens. Older days load when you pick them in History.
  salesDays: 180,
};
