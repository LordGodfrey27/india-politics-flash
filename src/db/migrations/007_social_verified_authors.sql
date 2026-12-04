-- Drop social posts whose author could not be confirmed; refresh social immediately
DELETE FROM social_post WHERE handle IS NULL;
DELETE FROM meta WHERE k = 'social_last_poll';
