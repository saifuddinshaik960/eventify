import jwt from 'jsonwebtoken';

/**
 * Builds JWT + role verification middleware wired to async DB user lookups.
 */
export function createAuthMiddleware({ getUserById, jwtSecret }) {
  return (requiredRole) => async (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      if (!header.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Please log in again' });
      }
      const token = header.slice(7).trim();
      if (!token) {
        return res.status(401).json({ error: 'Please log in again' });
      }

      let payload;
      try {
        payload = jwt.verify(token, jwtSecret);
      } catch {
        return res.status(401).json({ error: 'Please log in again' });
      }

      const user = await getUserById(payload.id);
      if (!user) {
        return res.status(401).json({ error: 'Account not found' });
      }

      if (requiredRole && user.role !== requiredRole) {
        return res
          .status(403)
          .json({ error: `Only ${requiredRole}s can do this` });
      }

      req.user = payload;
      req.currentUser = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
