/**
 * Converts chapter XML to HTML by applying an XSLT transformation.
 * The source XML is read from a file with the given chapter_id in the quarantana directory.
 * The XSLT stylesheet is read from a file named 'chapter.xslt' in the same directory as the script.
 * The transformed HTML is written to a file with the same name as the chapter_id in the current directory.
 * 
 * @param {string} chapter_id - The identifier of the chapter, used to construct the filenames of the source XML and the output HTML.
 * @returns {string} - The transformed HTML as a string.
 *
 * @example
 * // Convert chapter 2 XML to HTML
 * var html = convertXmlToHtml("cap2");
 * console.log(html);
 */

const path = require("path");
const fs = require('fs');
const { xsltProcess, xmlParse } = require('xslt-processor');


/**
 * Fixes token-join spacing in transformed chapter HTML.
 * The chapter XSLT emits a space after every <w> token, which produces
 * wrong spacing around punctuation encoded as separate <w> tokens
 * (e.g. "bravi ." or "« questo"). The TEI tokens are kept as-is because
 * their xml:ids anchor comment/translation alignments; the spacing is a
 * display concern fixed here.
 *
 * @param {string} html - The transformed chapter HTML.
 * @returns {string} - HTML with corrected spacing around punctuation tokens.
 */
function fixPunctuationSpacing(html) {
  // Drop the trailing space of a token when the next token starts with
  // punctuation that attaches to the left (. , ; : ! ? » closing paren).
  // Intervening tags (</i>, <i> etc.) between the two spans are allowed.
  html = html.replace(/ (<\/span>(?:<\/?[a-z][^>]*>)*<span[^>]*>)(?=[.,;:!?»)])/g, '$1');
  // Drop the trailing space of tokens ending with « or ( — they attach
  // to the token that follows.
  html = html.replace(/([«(]) (<\/span>)/g, '$1$2');
  // Elided forms split off as their own token (e.g. <w>d'</w> before a
  // persName-wrapped <w>Isaia</w>) attach to the next word: "d'Isaia".
  // Truncated forms (de', po', que', a', co'...) correctly keep their space.
  html = html.replace(/>(d'|l'|un'|dell'|all'|dall'|nell'|sull'|quell'|s'|c'|v'|gl') (<\/span>)/gi, '>$1$2');
  // Drop the last token's trailing space before the closing bracket of an
  // inline footnote (note place="bottom" rendered as [ ... ]).
  html = html.replace(/ (<\/span>(?:<\/?[a-z][^>]*>)*)\]/g, '$1]');
  return html;
}

function convertXmlToHtml(chapter_id) {
  xmlDoc = fs.readFileSync(`./quarantana/${chapter_id}.xml`, 'utf8');
  xslStylesheet = fs.readFileSync(__dirname + '/chapter.xslt', 'utf8');

  const xmlDocument = xmlParse(xmlDoc);
  const xsltDocument = xmlParse(xslStylesheet);
  const transformedXml = xsltProcess(xmlDocument, xsltDocument);
  // fs.writeFileSync(`./quarantana/html/${chapter_id}.html`, transformedXml);
  return fixPunctuationSpacing(transformedXml);
}

function convertXmlToHtmlWithImages(chapter_id) {
  xmlDoc = fs.readFileSync(`./quarantana/${chapter_id}.xml`, 'utf8');
  xslStylesheet = fs.readFileSync(__dirname + '/chapter_with_images.xslt', 'utf8');

  const xmlDocument = xmlParse(xmlDoc);
  const xsltDocument = xmlParse(xslStylesheet);
  const transformedXml = xsltProcess(xmlDocument, xsltDocument);
  // fs.writeFileSync(`./quarantana/html/${chapter_id}.html`, transformedXml);
  return insertFigures(fixPunctuationSpacing(transformedXml));
}

/**
 * Escapes text for an HTML attribute (server-side twin of escapeHtml in
 * combined_viewer.js, which runs in the browser).
 *
 * @param {string} text - Plain text.
 * @returns {string} - Text safe inside a double-quoted attribute.
 */
function escapeAttr(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}

const FIGURE_LABELS = { capolettera: 'Capolettera', intestazione: 'Intestazione' };

/**
 * Replaces the @@figura:<FICLIT id>@@ markers left by chapter_with_images.xslt
 * with the illustration, cropped from the FICLIT IIIF page image. Plates of
 * the Atlante link to /atlante#tavola=<id>; the other illustrations to their
 * FICLIT record. A figure missing from the index is dropped silently.
 *
 * @param {string} html - Chapter HTML with figure markers.
 * @returns {string} - Chapter HTML with the illustrations.
 */
function insertFigures(html) {
  let figures = {};
  try {
    figures = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'quarantana_figures.json'), 'utf8'));
  } catch (err) {
    console.error('Quarantana figure index not available:', err.message);
  }
  return html.replace(/@@figura:(\d+)@@/g, (marker, id) => {
    const f = figures[id];
    if (!f) return '';
    const [x, y, w, h] = f.region;
    const kind = f.type || 'altre_illustrazioni';
    const width = Math.min(w, kind === 'capolettera' ? 300 : 900);  // never upscale
    const src = `${f.iiif}/${x},${y},${w},${h}/${width},/0/default.jpg`;
    const alt = f.tavola || `${FIGURE_LABELS[kind] || 'Illustrazione'}, p. ${f.page}`;
    const href = f.tavola ? `./atlante#tavola=${id}` : `https://dl.ficlit.unibo.it/s/lib/item/${id}`;
    const title = f.tavola ? `${f.tavola} (Atlante Manzoni)` : 'DL FICLIT';
    return `<span class="figura figura-${kind}"><a href="${escapeAttr(href)}" target="_blank" rel="noopener"`
      + ` title="${escapeAttr(title)}"><img src="${escapeAttr(src)}" width="${w}" height="${h}"`
      + ` alt="${escapeAttr(alt)}" loading="lazy" decoding="async"></a></span>`;
  });
}


function convertCommentXMLToHtml(authorName, chapterName) {
  try {
    // Read and parse JSON file synchronously
    const data = fs.readFileSync('./commenti/output.json', 'utf8');
    const commentiInfo = JSON.parse(data);

    // Filter for the matching author's name and chapter name
    const matchingEntry = commentiInfo.find(entry => entry.curator === authorName);

    // Check if a matching entry was found
    if (matchingEntry) {
      // Extract the filename and send it as a response
      const authorFile = matchingEntry.filename;

      try {
        // Read XML and XSLT files synchronously
        //const xmlDoc = fs.readFileSync(`./commenti/xml/in_lavorazione/${authorFile}`, 'utf8');
        const xmlDoc = fs.readFileSync(`./commenti/xml/in_lavorazione/${authorFile}/${chapterName}.xml`, 'utf8');
        const xslStylesheet = fs.readFileSync(__dirname + '/comment.xslt', 'utf8');

        const xmlDocument = xmlParse(xmlDoc);
        const xsltDocument = xmlParse(xslStylesheet);
        const transformedXml = xsltProcess(xmlDocument, xsltDocument);

        return transformedXml;
      } catch (error) {
        if (error.code === 'ENOENT') {
          // File not found - this is expected for chapters not yet available
          // Return empty string to trigger the placeholder message, no console log needed
          return "";
        }
        // Re-throw unexpected errors
        throw error;
      }

    } else {
      // No matching entry found - return empty string to trigger placeholder
      return "";
    }
  } catch (err) {
    console.error("An error occurred:", err);
    return "";
  }
}


function convertTranslationXMLToHtml(language, chapterName) {
  try {
    // Read and parse JSON file synchronously
    const data = fs.readFileSync('./translations/output.json', 'utf8');
    const translationsInfo = JSON.parse(data);

    // Filter for the matching author's name
    const matchingEntry = translationsInfo.find(entry => entry.language === language);

    // Check if a matching entry was found
    if (matchingEntry) {
      // Extract the filename and send it as a response
      const authorFile = matchingEntry.filename;

      // Read XML and XSLT files synchronously
      let xmlDoc;
      try {
        xmlDoc = fs.readFileSync(`./translations/${language}/${chapterName}.xml`, 'utf8');
      } catch (error) {
        return "Questo capitolo non è ancora stato digitalizzato."; // Error message for file read failure
      }
      // Check if the XML document is empty
      if (!xmlDoc) {
        console.log("No matching entry found for the specified language.", language);
        return "This language is not available for this chapter yet."; // Message for no XML
      }
      const xslStylesheet = fs.readFileSync(__dirname + '/translation.xslt', 'utf8');

      const xmlDocument = xmlParse(xmlDoc);
      const xsltDocument = xmlParse(xslStylesheet);
      const transformedXml = xsltProcess(xmlDocument, xsltDocument);

      return transformedXml;

    } else {
      console.log("No matching entry found for the specified language.", language);
      return "";
    }
  } catch (err) {
    console.error("An error occurred:", err);
    return "";
  }
}



/**
 * Extracts notes from a TEI XML document with their target and targetEnd attributes.
 * Used for grouping comments by their position in the original text.
 *
 * @param {string} xmlContent - The XML content as a string
 * @returns {Array<Object>} - Array of note objects with target, targetEnd, and content properties
 *
 * @example
 * // Extract notes from commentary XML
 * const notes = extractNotesFromXML(xmlContent);
 * // Returns: [{ target: '#w001', targetEnd: '#w005', content: 'text content' }, ...]
 */
function extractNotesFromXML(xmlContent) {
  try {
    // Use regex to extract note elements since DOM parsing isn't working well
    // Support both single and double quotes for attribute values
    const noteRegex = /<note[^>]*xml:id=["']([^"']*)["'][^>]*type=["']comment["'][^>]*target=["']([^"']*)["'](?:[^>]*targetEnd=["']([^"']*)["'])?[^>]*>(.*?)<\/note>/gs;
    const notes = [];

    let match;
    while ((match = noteRegex.exec(xmlContent)) !== null) {
      const target = match[2];
      const targetEnd = match[3] || '';
      const noteContent = match[4];

      // Skip notes without target attributes
      if (!target) {
        continue;
      }

      // Extract text from <ref rend="bold"> and remaining text
      // Pattern: <ref rend="bold">Reference</ref>: text content
      const refMatch = noteContent.match(/<ref[^>]*rend="bold"[^>]*>([^<]*)<\/ref>\s*:\s*(.*)/s);

      let content;
      if (refMatch) {
        const refText = refMatch[1].trim();
        const mainText = refMatch[2].trim();
        content = `${refText}: ${mainText}`;
      } else {
        // No ref tag, just extract plain text
        content = noteContent.replace(/<[^>]*>/g, '').trim();
      }

      notes.push({
        target: target,
        targetEnd: targetEnd,
        content: content
      });
    }

    return notes;
  } catch (error) {
    console.error('Error extracting notes from XML:', error);
    return [];
  }
}

/**
 * First year of a commentary's date, for chronological sorting.
 *
 * @param {number|string|null} date - A year (1958) or a range ("1893-1902").
 * @returns {number} - The (first) year; undated commentaries sort last.
 */
function commentaryYear(date) {
  const year = parseInt(String(date === null || date === undefined ? '' : date), 10);
  return Number.isNaN(year) ? Number.MAX_SAFE_INTEGER : year;
}

/**
 * Aggregates all available commentaries for a given chapter, grouped by target ID.
 * Reads all curator XML files and organizes comments by their position in the original text.
 *
 * @param {string} chapterName - The chapter identifier (e.g., 'cap1', 'cap2')
 * @returns {Object} - Object with target IDs as keys and arrays of comment data as values
 *
 * @example
 * // Get all comments for chapter 1
 * const comments = aggregateCommentsForChapter('cap1');
 * // Returns: {
 * //   '#w001-#w005': [{ curator: 'Angelini', content: '...' }, { curator: 'Petrocchi', content: '...' }],
 * //   '#w006': [{ curator: 'Angelini', content: '...' }]
 * // }
 */
function aggregateCommentsForChapter(chapterName) {
  try {
    // Read the JSON file to get all available curators
    const data = fs.readFileSync('./commenti/output.json', 'utf8');
    const commentiInfo = JSON.parse(data);

    const aggregatedComments = {};

    // Iterate through each curator
    for (const entry of commentiInfo) {
      const curatorName = entry.curator;
      const authorFile = entry.filename;
      const curatorDate = entry.date || null; // Get the date from output.json

      try {
        // Read the XML file for this curator and chapter
        const xmlPath = `./commenti/xml/in_lavorazione/${authorFile}/${chapterName}.xml`;
        const xmlContent = fs.readFileSync(xmlPath, 'utf8');

        // Extract all notes with their target attributes
        const notes = extractNotesFromXML(xmlContent);

        // Group notes by their target range
        for (const note of notes) {
          // Skip invalid targets (e.g., "quarantana" without file/ID, or targets with "None")
          if (!note.target ||
              note.target === 'quarantana' ||
              note.target.includes('None') ||
              (note.targetEnd && note.targetEnd.includes('None'))) {
            continue;
          }

          // Create a key combining target and targetEnd
          const targetKey = note.targetEnd
            ? `${note.target}-${note.targetEnd}`
            : note.target;

          // Initialize array for this target if it doesn't exist
          if (!aggregatedComments[targetKey]) {
            aggregatedComments[targetKey] = [];
          }

          // Add this comment to the group with date
          aggregatedComments[targetKey].push({
            curator: curatorName,
            date: curatorDate,
            content: note.content,
            target: note.target,
            targetEnd: note.targetEnd
          });
        }
      } catch (error) {
        if (error.code === 'ENOENT') {
          // File not found - this curator doesn't have this chapter yet
          // Skip silently (this is expected)
          continue;
        }
        // Log unexpected errors but continue processing other curators
        console.error(`Error processing ${curatorName} for ${chapterName}:`, error);
      }
    }

    // Within a passage, show the commentaries in chronological order, oldest
    // first (output.json lists them alphabetically). The sort is stable, so
    // commentaries of the same year keep their alphabetical order.
    for (const targetKey of Object.keys(aggregatedComments)) {
      aggregatedComments[targetKey].sort((a, b) => commentaryYear(a.date) - commentaryYear(b.date));
    }

    return aggregatedComments;
  } catch (error) {
    console.error('Error aggregating comments:', error);
    return {};
  }
}

module.exports = {
  convertXmlToHtml,
  convertCommentXMLToHtml,
  convertXmlToHtmlWithImages,
  convertTranslationXMLToHtml,
  extractNotesFromXML,
  aggregateCommentsForChapter
};
