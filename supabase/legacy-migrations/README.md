# Historical migrations only

These are the original 13 migrations, unchanged and outside the active CLI migration directory. They correspond to the previous deployment, not the fresh installation. Do not replay them on a new server: they include example data and replace unrelated Storage policies.

The new baseline is in [../migrations/](../migrations/). It is not an upgrade for an existing deployment. Do not point it at the previous project or repair migration history to force it through.
