AlaSQL SECURITY.md

Lovely to hear you found a security problem. Now we can solve it together. 

Please report it privately through GitHub's vulnerability reporting

https://github.com/AlaSQL/alasql/security/advisories/new

If if you don't mind, please write an email to Mathias and Andrey so we can take action faster:

    hi@mwulff.com
    agershun@gmail.com

Please note that AlaSQL deliberately runs an SQL command with the rights of the process. A query can read and write files and fetch URLs (for example `SELECT * FROM CSV('data.csv')` and `SELECT * INTO JSON('out.json')`) so generally it is up to the application using AlaSQL to protect against SQL injections if SQL is constructued partly from untrusted sources.

For security updates we look at affected versions and how a fix might make sense across different releases, but in general we are comitted to update each minor patch from v0.5+ meaning we will considere how to release a patched version for each of:

v0.5.x
v0.6.x
v1.7.x
v2.0.x
v2.1.x
v2.2.x
v2.3.x
v2.4.x
v2.5.x
v3.0.x
v3.1.x
v4.0.x
v4.1.x
v4.2.x
v4.3.x
v4.4.x
v4.5.x
v4.6.x
v4.7.x
v4.8.x
v4.9.x
v4.10.x
v4.11.x
v4.12.x
v4.13.x
v4.14.x
v4.15.x
v4.16.x
v4.17.x
v4.18.x
v4.19.x
v4.20.x
v4.21.x
v4.22.x
v4.23.x










