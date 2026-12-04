-- Re-run the social refresh immediately after the author-matching fix
DELETE FROM meta WHERE k = 'social_last_poll';
