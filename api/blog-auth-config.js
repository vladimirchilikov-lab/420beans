// Blog auth config.
// Returns ONLY public Supabase Auth values (URL + anon/public key).
// NEVER returns SUPABASE_SERVICE_KEY / service role / DB password / JWT secret.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const url = process.env.SUPABASE_URL || '';
  const anon = process.env.SUPABASE_ANON_KEY || '';

  if (!url || !anon) {
    return res.status(503).json({
      error: 'blog_auth_not_configured',
      message: 'Set SUPABASE_URL + SUPABASE_ANON_KEY (server env). Service key is not used here.',
    });
  }

  return res.status(200).json({
    supabaseUrl: url,
    supabaseAnonKey: anon, // public anon key only; NOT service key; no secret printed server-side
    environment: process.env.VERCEL_ENV || 'local',
  });
};
