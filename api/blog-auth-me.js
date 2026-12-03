// Confirm Supabase Auth user + active admin_users role.
// Service key is SERVER-ONLY; never printed; never sent to browser.
// Returns only { authenticated, user_id, role, active, mode }. No tokens/secrets.

let createClientFn = null;
function getCreateClient() {
  if (!createClientFn) createClientFn = require('@supabase/supabase-js').createClient;
  return createClientFn;
}

const PRODUCTION_SUPABASE_REF = 'qgqgxlzrvltzmtpnldfx';

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const supabaseUrl = process.env.SUPABASE_URL || '';
  const serviceKey = process.env.SUPABASE_SERVICE_KEY || '';
  if (supabaseUrl.includes(PRODUCTION_SUPABASE_REF)) {
    return res.status(503).json({ error: 'production_supabase_not_allowed_for_staging_blog_auth' });
  }

  const headers = req.headers || {};
  const token = (headers.authorization || '').startsWith('Bearer ') ? headers.authorization.split('Bearer ')[1] : '';
  if (!token) return res.status(401).json({ error: 'Missing token' });
  if (!supabaseUrl || !serviceKey) return res.status(503).json({ error: 'blog_auth_not_configured' });

  try {
    const supabase = getCreateClient()(supabaseUrl, serviceKey);
    const { data, error } = await supabase.auth.getUser(token);
    const user = data && data.user;
    if (error || !user || !user.id) return res.status(401).json({ error: 'Invalid token' });

    const { data: admin } = await supabase
      .from('admin_users')
      .select('user_id, role, active')
      .eq('user_id', user.id)
      .eq('active', true)
      .maybeSingle();

    if (!admin || !admin.active) {
      return res.status(403).json({ error: 'No active admin_users row' });
    }

    return res.status(200).json({
      authenticated: true,
      user_id: user.id, // actor id, not a secret key
      role: admin.role,
      active: admin.active,
      mode: 'supabase-auth',
    });
  } catch (_) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};
