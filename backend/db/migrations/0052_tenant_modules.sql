-- Which parts of the product a company has switched on (reshape plan W0).
--
-- The reshaped product is one engine with many modules, and a small company does
-- not want the menu of all of them. This list says which ones its people see.
-- NULL means every module, which is what every company created so far has, so
-- nothing changes for them.
--
-- It hides, it does not enforce: the API still checks permissions on every
-- request, exactly as before. A hidden module's endpoints keep working, which is
-- what lets a company switch one on later without migrating anything.
ALTER TABLE tenants ADD COLUMN enabled_modules text[];

COMMENT ON COLUMN tenants.enabled_modules IS
  'Module keys this tenant shows in its menus (see modules/system/modules.ts); NULL = all of them.';
