# Third-party notices

nwp500-monitor uses other people's work. The Python libraries below are not included in this project or its packages: setup downloads them from PyPI, and each one brings its own license file. The font is included.

This is an unofficial project. It is not affiliated with Navien, and Navien has not approved it.

## nwp500-python

Version 9.16.8. The library that talks to Navien's service. Author: Emmanuel Levijarvi. <https://github.com/eman/nwp500-python>

```
The MIT License (MIT)

Copyright (c) 2025 Emmanuel Levijarvi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Other libraries

| Library | Version | License | Link |
|---|---|---|---|
| aiohappyeyeballs | 2.7.1 | PSF-2.0 | https://github.com/aio-libs/aiohappyeyeballs |
| aiohttp | 3.14.5 | Apache-2.0 AND MIT | https://github.com/aio-libs/aiohttp |
| aiosignal | 1.4.0 | Apache 2.0 | https://github.com/aio-libs/aiosignal |
| annotated-types | 0.9.0 | MIT | https://github.com/annotated-types/annotated-types |
| attrs | 26.1.0 | MIT | https://github.com/python-attrs/attrs |
| awscrt | 0.38.3 | Apache-2.0 | https://github.com/awslabs/aws-crt-python |
| frozenlist | 1.8.0 | Apache-2.0 | https://github.com/aio-libs/frozenlist |
| idna | 3.22 | BSD-3-Clause | https://github.com/kjd/idna |
| multidict | 7.3.0 | Apache-2.0 | https://github.com/aio-libs/multidict |
| propcache | 0.5.4 | Apache-2.0 | https://github.com/aio-libs/propcache |
| pydantic | 2.14.4 | MIT | https://github.com/pydantic/pydantic |
| pydantic-core | 2.50.5 | MIT | https://github.com/pydantic/pydantic |
| typing-extensions | 4.16.0 | PSF-2.0 | https://github.com/python/typing_extensions |
| typing-inspection | 0.4.5 | MIT | https://github.com/pydantic/typing-inspection |
| yarl | 1.25.1 | Apache-2.0 | https://github.com/aio-libs/yarl |

## Archivo font (included)

SIL Open Font License 1.1. Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)

The font and the full license text are in `src/nwp500_monitor/page/fonts/` (`archivo-latin-wdth-normal.woff2` and `OFL.txt`). In an installed copy they are in the program's `page/fonts/` folder.

## Downloaded when needed (not included)

If the computer has no Python 3.14, setup may download these:

- uv, under MIT OR Apache-2.0. <https://github.com/astral-sh/uv>
- Python, under PSF-2.0. <https://www.python.org>
