/* libraries */
const express = require("express");

/* router */
const router = express.Router();

/**
 * Atlante Manzoni — the Quarantana plates by place, chapter and character.
 * The app itself is static (assets/atlante/) and is shown in a full-height
 * frame under the site navbar, so the site's global CSS cannot reach it.
 * Its interface is Italian in both language versions of the site.
 */
router.get("/atlante", (req, res) => {
    res.render("atlante", {
        currentLang: req.getLocale()
    });
});

/* export the module */
module.exports = router;
