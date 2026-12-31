import react from '@vitejs/plugin-react';
export default{
 plugins:[react()],
 build:{
  rollupOptions:{
   output:{
    // Stable third-party chunks stay cached across app deploys; app code changes only bust the small entry chunk.
    manualChunks:{
     react:['react','react-dom','react-dom/client'],
     supabase:['@supabase/supabase-js']
    }
   }
  }
 }
};
