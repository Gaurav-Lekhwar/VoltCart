import { cookieName, cookieOptions } from "./session.js";

export default function logout(req, res, next) {
  req.session.destroy((error) => {
    if (error) return next(error);

    res.clearCookie(cookieName, cookieOptions);
    res.status(204).end();
  });
}
